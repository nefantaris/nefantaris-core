import {
    assertKnownKeys,
    quotedList,
    readManifestMap,
    readOptionalFlag,
    readOptionalText,
    readRequiredText,
} from "../manifest.js";
import { NefantarisError } from "../NefantarisError.js";
import { isJsonObject } from "../narrow.js";
import {
    isOffered,
    offeredList,
    readOptionList,
    type ChoiceOption,
} from "../options.js";
import { isSitePathOrHttpsUrl, sitePathOrHttpsUrl } from "../siteUrl.js";

export type ColorValue = { light: string; dark: string };

type SettingCommon = {
    label: string;
    description: string | null;
    group: string | null;
};

export type ColorSetting = SettingCommon & {
    type: "color";
    css: string | null;
    default: ColorValue;
    example: ColorValue | null;
};

export type SelectOption = ChoiceOption & { css: string | null };

export type SelectSetting = SettingCommon & {
    type: "select";
    css: string | null;
    options: SelectOption[];
    default: string;
    example: string | null;
};

export type BooleanSetting = SettingCommon & {
    type: "boolean";
    default: boolean;
    example: boolean | null;
};

export type TextSetting = SettingCommon & {
    type: "text";
    multiline: boolean;
    default: string;
    example: string | null;
};

export type ImageSetting = SettingCommon & {
    type: "image";
    default: string | null;
    example: string | null;
};

export type SettingDefinition =
    ColorSetting | SelectSetting | BooleanSetting | TextSetting | ImageSetting;

export type SettingType = SettingDefinition["type"];

export type SettingDefinitions = Record<string, SettingDefinition>;

export type SettingValue = ColorValue | string | boolean | null;

export type SettingValues = Record<string, SettingValue>;

export type SettingRules = { allowsCss: boolean };

export const themeSettingRules: SettingRules = { allowsCss: true };

export const pluginSettingRules: SettingRules = { allowsCss: false };

const settingTypes: SettingType[] = [
    "color",
    "select",
    "boolean",
    "text",
    "image",
];

const commonKeys = [
    "type",
    "label",
    "description",
    "group",
    "default",
    "example",
];

const typeKeys: Record<SettingType, string[]> = {
    color: ["css"],
    select: ["css", "options"],
    boolean: [],
    text: ["multiline"],
    image: [],
};

const settingNamePattern = /^[a-z][A-Za-z0-9]*$/;
const hexColorPattern = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const customPropertyPattern = /^--[A-Za-z0-9-]+$/;
const unsafeCssCharacters = /[{};<]/;

export const hexColorRule = 'must be a hex colour such as "#1d4ed8"';

export const isHexColor = (value: unknown): value is string =>
    typeof value === "string" && hexColorPattern.test(value);

export const settingCssProperty = (
    definition: SettingDefinition
): string | null =>
    definition.type === "color" || definition.type === "select"
        ? definition.css
        : null;

const isSettingType = (value: unknown): value is SettingType =>
    settingTypes.some((type) => type === value);

const readType = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string
): SettingType => {
    if (!isSettingType(source.type)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.type" must be one of ${quotedList(settingTypes)}`
        );
    }
    return source.type;
};

const readCss = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string
): string | null => {
    const { css } = source;
    if (css === undefined) {
        return null;
    }
    if (typeof css !== "string" || !customPropertyPattern.test(css)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.css" must be a CSS custom property name such as "--color-primary"`
        );
    }
    return css;
};

const readColorDefault = (
    value: unknown,
    key: string,
    manifestPath: string
): ColorValue => {
    if (isHexColor(value)) {
        return { light: value, dark: value };
    }
    if (!isJsonObject(value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" ${hexColorRule}, or an object with "light" and "dark" hex colours`
        );
    }
    assertKnownKeys(value, key, ["light", "dark"], manifestPath);
    const { light, dark } = value;
    if (!isHexColor(light)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.light" ${hexColorRule}`
        );
    }
    if (!isHexColor(dark)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.dark" ${hexColorRule}`
        );
    }
    return { light, dark };
};

const readSelectOptions = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string
): SelectOption[] =>
    readOptionList(
        source.options,
        `${key}.options`,
        ["value", "label", "css"],
        manifestPath
    ).map(({ key: optionKey, source: option, value, label }) => {
        const { css } = option;
        if (
            css !== undefined &&
            (typeof css !== "string" ||
                css === "" ||
                unsafeCssCharacters.test(css))
        ) {
            throw new NefantarisError(
                `${manifestPath}: "${optionKey}.css" must be a non-empty CSS value without "{", "}", ";", or "<"`
            );
        }
        return { value, label, css: css ?? null };
    });

const readSelectDefault = (
    value: unknown,
    options: SelectOption[],
    key: string,
    manifestPath: string
): string => {
    if (typeof value !== "string" || !isOffered(options, value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be one of the option values: ${offeredList(options)}`
        );
    }
    return value;
};

const readBooleanDefault = (
    value: unknown,
    key: string,
    manifestPath: string
): boolean => {
    if (typeof value !== "boolean") {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be true or false`
        );
    }
    return value;
};

const readTextDefault = (
    value: unknown,
    key: string,
    manifestPath: string
): string => {
    if (typeof value !== "string") {
        throw new NefantarisError(`${manifestPath}: "${key}" must be a string`);
    }
    return value;
};

const readImageDefault = (
    value: unknown,
    key: string,
    manifestPath: string
): string | null => {
    if (value === null) {
        return null;
    }
    if (typeof value !== "string" || !isSitePathOrHttpsUrl(value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be null or ${sitePathOrHttpsUrl}`
        );
    }
    return value;
};

type ValueReader<Value> = (value: unknown, valueKey: string) => Value;

const readDefaultAndExample = <Value>(
    source: Record<string, unknown>,
    key: string,
    readValue: ValueReader<Value>
): { default: Value; example: Value | null } => ({
    default: readValue(source.default, `${key}.default`),
    example:
        source.example === undefined
            ? null
            : readValue(source.example, `${key}.example`),
});

const assertCssAllowed = (
    source: Record<string, unknown>,
    type: SettingType,
    rules: SettingRules,
    key: string,
    manifestPath: string
): void => {
    if (source.css === undefined) {
        return;
    }
    if (!rules.allowsCss) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.css" is not allowed — a plugin's settings never write CSS`
        );
    }
    if (!typeKeys[type].includes("css")) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.css" is only allowed on "color" and "select" settings`
        );
    }
};

const readDefinition = (
    source: Record<string, unknown>,
    rules: SettingRules,
    key: string,
    manifestPath: string
): SettingDefinition => {
    const type = readType(source, key, manifestPath);
    assertCssAllowed(source, type, rules, key, manifestPath);
    assertKnownKeys(
        source,
        key,
        [...commonKeys, ...typeKeys[type]],
        manifestPath
    );
    const common: SettingCommon = {
        label: readRequiredText(source, "label", key, manifestPath),
        description: readOptionalText(source, "description", key, manifestPath),
        group: readOptionalText(source, "group", key, manifestPath),
    };
    if (type === "color") {
        return {
            type,
            ...common,
            css: readCss(source, key, manifestPath),
            ...readDefaultAndExample(source, key, (value, valueKey) =>
                readColorDefault(value, valueKey, manifestPath)
            ),
        };
    }
    if (type === "select") {
        const options = readSelectOptions(source, key, manifestPath);
        return {
            type,
            ...common,
            css: readCss(source, key, manifestPath),
            options,
            ...readDefaultAndExample(source, key, (value, valueKey) =>
                readSelectDefault(value, options, valueKey, manifestPath)
            ),
        };
    }
    if (type === "boolean") {
        return {
            type,
            ...common,
            ...readDefaultAndExample(source, key, (value, valueKey) =>
                readBooleanDefault(value, valueKey, manifestPath)
            ),
        };
    }
    if (type === "text") {
        return {
            type,
            ...common,
            multiline: readOptionalFlag(source, "multiline", key, manifestPath),
            ...readDefaultAndExample(source, key, (value, valueKey) =>
                readTextDefault(value, valueKey, manifestPath)
            ),
        };
    }
    return {
        type,
        ...common,
        ...readDefaultAndExample(source, key, (value, valueKey) =>
            readImageDefault(value, valueKey, manifestPath)
        ),
    };
};

const assertDistinctCss = (
    definitions: SettingDefinitions,
    manifestPath: string
): void => {
    const writers = new Map<string, string>();
    for (const [name, definition] of Object.entries(definitions)) {
        const css = settingCssProperty(definition);
        if (css === null) {
            continue;
        }
        const earlier = writers.get(css);
        if (earlier !== undefined) {
            throw new NefantarisError(
                `${manifestPath}: "settings.${name}.css" is "${css}", which "settings.${earlier}.css" already writes`
            );
        }
        writers.set(css, name);
    }
};

export const readSettingDefinitions = (
    value: unknown,
    manifestPath: string,
    rules: SettingRules = themeSettingRules
): SettingDefinitions => {
    const definitions: SettingDefinitions = {};
    for (const [name, source] of Object.entries(
        readManifestMap(value, "settings", manifestPath)
    )) {
        const key = `settings.${name}`;
        if (!settingNamePattern.test(name)) {
            throw new NefantarisError(
                `${manifestPath}: "${key}" must start with a lowercase letter and use only letters and digits, such as "primaryColor"`
            );
        }
        if (!isJsonObject(source)) {
            throw new NefantarisError(
                `${manifestPath}: "${key}" must be an object`
            );
        }
        definitions[name] = readDefinition(source, rules, key, manifestPath);
    }
    assertDistinctCss(definitions, manifestPath);
    return definitions;
};
