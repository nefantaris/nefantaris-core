import { assertKnownKeys, quotedList } from "../manifest.js";
import { NefantarisError } from "../NefantarisError.js";
import { isJsonObject } from "../narrow.js";
import type {
    SettingDefinitions,
    SettingValue,
    SettingValues,
} from "../settings/definitions.js";

export type HeadTagName = "script" | "link";

export type HeadAttributeValue = string | true;

export type PluginHeadTag = {
    tag: HeadTagName;
    attributes: Record<string, HeadAttributeValue>;
    when: string | null;
};

export type HeadTagSummary = PluginHeadTag & { active: boolean };

type AttributeRule = {
    values?: string[];
    isFlag?: boolean;
    isUrl?: boolean;
    interpolates?: boolean;
};

const headTagNames: HeadTagName[] = ["script", "link"];

const headTagKeys = ["tag", "attributes", "when"];

const sharedAttributes: Record<string, AttributeRule> = {
    crossorigin: { values: ["anonymous", "use-credentials"] },
    integrity: {},
    referrerpolicy: {
        values: [
            "no-referrer",
            "no-referrer-when-downgrade",
            "origin",
            "origin-when-cross-origin",
            "same-origin",
            "strict-origin",
            "strict-origin-when-cross-origin",
            "unsafe-url",
        ],
    },
    fetchpriority: { values: ["high", "low", "auto"] },
};

const tagAttributes: Record<HeadTagName, Record<string, AttributeRule>> = {
    script: {
        src: { isUrl: true, interpolates: true },
        async: { isFlag: true },
        defer: { isFlag: true },
        nomodule: { isFlag: true },
        type: { values: ["module"] },
        ...sharedAttributes,
    },
    link: {
        rel: {
            values: [
                "preconnect",
                "dns-prefetch",
                "preload",
                "modulepreload",
                "prefetch",
                "stylesheet",
            ],
        },
        href: { isUrl: true, interpolates: true },
        as: {},
        type: {},
        media: {},
        ...sharedAttributes,
    },
};

const requiredAttributes: Record<HeadTagName, string[]> = {
    script: ["src"],
    link: ["rel", "href"],
};

const dataAttributePattern = /^data-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const placeholderPattern = /\{\{([^{}]*)\}\}/g;
const settingNamePattern = /^[a-z][A-Za-z0-9]*$/;
const fixedOriginPattern = /^https:\/\/[^/?#\s{}]+\//;
const interpolatedTypes = new Set(["text", "select"]);

export const pluginMarkerAttribute = "data-nefantaris-plugin";

const dataAttributeRule: AttributeRule = { interpolates: true };

const attributeRuleFor = (
    tag: HeadTagName,
    name: string
): AttributeRule | undefined => {
    if (dataAttributePattern.test(name)) {
        return dataAttributeRule;
    }
    const rules = tagAttributes[tag];
    return Object.hasOwn(rules, name) ? rules[name] : undefined;
};

export const interpolatedSettings = (value: HeadAttributeValue): string[] =>
    value === true
        ? []
        : [...value.matchAll(placeholderPattern)].map((match) => match[1]);

const literalParts = (value: string): string =>
    value.replaceAll(placeholderPattern, "");

const isFixedHttpsUrl = (value: string, placeholders: string[]): boolean => {
    if (placeholders.length > 0) {
        return fixedOriginPattern.test(value);
    }
    return URL.canParse(value) && new URL(value).protocol === "https:";
};

const assertSettingNamed = (
    name: string,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): void => {
    if (!settingNamePattern.test(name) || !Object.hasOwn(settings, name)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" names the setting "${name}", which "settings" does not declare`
        );
    }
};

const readStringAttribute = (
    value: string,
    rule: AttributeRule,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): string => {
    const placeholders = interpolatedSettings(value);
    const literal = literalParts(value);
    if (literal.includes("{{") || literal.includes("}}")) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" has an unclosed "{{" or "}}" — write a setting as {{settingName}}`
        );
    }
    if (placeholders.length > 0 && rule.interpolates !== true) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" cannot hold a setting — only "src", "href", and "data-*" attributes can`
        );
    }
    for (const name of placeholders) {
        assertSettingNamed(name, settings, key, manifestPath);
        if (!interpolatedTypes.has(settings[name].type)) {
            throw new NefantarisError(
                `${manifestPath}: "${key}" holds "${name}", whose type is "${settings[name].type}" — only text and select settings can be written into an attribute`
            );
        }
    }
    if (rule.isUrl === true && !isFixedHttpsUrl(value, placeholders)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an absolute https: URL whose origin and first "/" are written out before any setting, such as "https://example.com/script.js?id={{siteId}}"`
        );
    }
    if (rule.values !== undefined && !rule.values.includes(value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be one of ${quotedList(rule.values)}`
        );
    }
    return value;
};

const readAttributeValue = (
    value: unknown,
    rule: AttributeRule,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): HeadAttributeValue => {
    if (rule.isFlag === true) {
        if (value !== true) {
            throw new NefantarisError(
                `${manifestPath}: "${key}" must be true — leave it out to omit the attribute`
            );
        }
        return value;
    }
    if (typeof value !== "string" || value === "") {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be a non-empty string`
        );
    }
    return readStringAttribute(value, rule, settings, key, manifestPath);
};

const readAttributes = (
    value: unknown,
    tag: HeadTagName,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): Record<string, HeadAttributeValue> => {
    if (!isJsonObject(value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an object of attribute names and values`
        );
    }
    const attributes: Record<string, HeadAttributeValue> = {};
    for (const [name, attributeValue] of Object.entries(value)) {
        const attributeKey = `${key}.${name}`;
        const rule = attributeRuleFor(tag, name);
        if (rule === undefined) {
            throw new NefantarisError(
                `${manifestPath}: "${attributeKey}" is not an attribute a plugin may set on <${tag}> — it accepts ${quotedList(Object.keys(tagAttributes[tag]))} and "data-*"`
            );
        }
        attributes[name] = readAttributeValue(
            attributeValue,
            rule,
            settings,
            attributeKey,
            manifestPath
        );
    }
    for (const name of requiredAttributes[tag]) {
        if (attributes[name] === undefined) {
            throw new NefantarisError(
                `${manifestPath}: "${key}.${name}" is required on <${tag}>`
            );
        }
    }
    return attributes;
};

const isHeadTagName = (value: unknown): value is HeadTagName =>
    headTagNames.some((name) => name === value);

const readWhen = (
    source: Record<string, unknown>,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): string | null => {
    const { when } = source;
    if (when === undefined) {
        return null;
    }
    if (typeof when !== "string") {
        throw new NefantarisError(
            `${manifestPath}: "${key}.when" must be the name of a setting`
        );
    }
    assertSettingNamed(when, settings, `${key}.when`, manifestPath);
    return when;
};

const readHeadTag = (
    source: unknown,
    settings: SettingDefinitions,
    key: string,
    manifestPath: string
): PluginHeadTag => {
    if (!isJsonObject(source)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an object with "tag" and "attributes"`
        );
    }
    assertKnownKeys(source, key, headTagKeys, manifestPath);
    const { tag } = source;
    if (!isHeadTagName(tag)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.tag" must be one of ${quotedList(headTagNames)}`
        );
    }
    return {
        tag,
        attributes: readAttributes(
            source.attributes,
            tag,
            settings,
            `${key}.attributes`,
            manifestPath
        ),
        when: readWhen(source, settings, key, manifestPath),
    };
};

export const readPluginHead = (
    value: unknown,
    settings: SettingDefinitions,
    manifestPath: string
): PluginHeadTag[] => {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new NefantarisError(
            `${manifestPath}: "provides.head" must be an array of { "tag", "attributes" } objects`
        );
    }
    return value.map((entry: unknown, index) =>
        readHeadTag(
            entry,
            settings,
            `provides.head[${String(index)}]`,
            manifestPath
        )
    );
};

const isFilled = (value: SettingValue | undefined): boolean => {
    if (typeof value === "string") {
        return value.trim() !== "";
    }
    return value !== null && value !== undefined && value !== false;
};

const settingText = (value: SettingValue | undefined): string =>
    typeof value === "string" ? value.trim() : "";

export const isHeadTagActive = (
    tag: PluginHeadTag,
    values: SettingValues
): boolean =>
    (tag.when === null || isFilled(values[tag.when])) &&
    Object.values(tag.attributes)
        .flatMap((value) => interpolatedSettings(value))
        .every((name) => isFilled(values[name]));

const resolvedAttribute = (
    tag: PluginHeadTag,
    name: string,
    value: HeadAttributeValue,
    values: SettingValues
): HeadAttributeValue => {
    if (value === true) {
        return value;
    }
    const isUrl = attributeRuleFor(tag.tag, name)?.isUrl === true;
    return value.replaceAll(placeholderPattern, (_match, setting: string) => {
        const text = settingText(values[setting]);
        return isUrl ? encodeURIComponent(text) : text;
    });
};

const escapeAttribute = (value: string): string =>
    value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");

export const renderHeadTag = (
    tag: PluginHeadTag,
    pluginName: string,
    values: SettingValues
): string => {
    const attributes = [
        ...Object.entries(tag.attributes).map(([name, value]) => {
            const resolved = resolvedAttribute(tag, name, value, values);
            return resolved === true
                ? name
                : `${name}="${escapeAttribute(resolved)}"`;
        }),
        `${pluginMarkerAttribute}="${escapeAttribute(pluginName)}"`,
    ].join(" ");
    return tag.tag === "script"
        ? `<script ${attributes}></script>`
        : `<link ${attributes} />`;
};

export const summarizeHeadTags = (
    tags: PluginHeadTag[],
    values: SettingValues
): HeadTagSummary[] =>
    tags.map((tag) => ({ ...tag, active: isHeadTagActive(tag, values) }));
