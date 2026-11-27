import {
    assertComponentName,
    assertKnownKeys,
    quotedList,
    readContainedPath,
    readManifestMap,
    readOptionalFlag,
    readOptionalText,
    readRequiredText,
} from "../manifest.js";
import { NefantarisError } from "../NefantarisError.js";
import { isJsonObject } from "../narrow.js";
import { readOptionList, type ChoiceOption } from "../options.js";
import { attributeValueRule, isValidAttributeValue } from "./attributes.js";

export type DirectiveBody = "none" | "markdown" | "images";

type AttributeCommon = {
    label: string;
    description: string | null;
    required: boolean;
};

export type TextAttribute = AttributeCommon & {
    type: "text";
    multiline: boolean;
    default: string | null;
    example: string | null;
};

export type SelectAttribute = AttributeCommon & {
    type: "select";
    options: ChoiceOption[];
    default: string | null;
    example: string | null;
};

export type BooleanAttribute = AttributeCommon & {
    type: "boolean";
    default: boolean | null;
    example: boolean | null;
};

export type ImageAttribute = AttributeCommon & {
    type: "image";
    alt: string | null;
    default: string | null;
    example: string | null;
};

export type UrlAttribute = AttributeCommon & {
    type: "url";
    default: string | null;
    example: string | null;
};

export type DirectiveAttribute =
    | TextAttribute
    | SelectAttribute
    | BooleanAttribute
    | ImageAttribute
    | UrlAttribute;

export type AttributeType = DirectiveAttribute["type"];

export type DirectiveText = {
    label: string;
    description: string | null;
    required: boolean;
};

export type DirectiveSchema = {
    label: string;
    description: string | null;
    body: DirectiveBody;
    placeholder: string | null;
    text: DirectiveText | null;
    attributes: Record<string, DirectiveAttribute>;
};

export type DirectiveSchemas = Record<string, DirectiveSchema>;

export type Directives = {
    paths: Record<string, string>;
    schemas: DirectiveSchemas;
};

export const defaultDirectiveBody: DirectiveBody = "markdown";

const directiveBodies: DirectiveBody[] = ["none", "markdown", "images"];

const attributeTypes: AttributeType[] = [
    "text",
    "select",
    "boolean",
    "image",
    "url",
];

const directiveKeys = [
    "path",
    "label",
    "description",
    "body",
    "placeholder",
    "text",
    "attributes",
];

const textKeys = ["label", "description", "required"];

const commonAttributeKeys = [
    "type",
    "label",
    "description",
    "required",
    "default",
    "example",
];

const attributeTypeKeys: Record<AttributeType, string[]> = {
    text: ["multiline"],
    select: ["options"],
    boolean: [],
    image: ["alt"],
    url: [],
};

type AttributeValueField = "default" | "example";

const isAttributeType = (value: unknown): value is AttributeType =>
    attributeTypes.some((type) => type === value);

const isDirectiveBody = (value: unknown): value is DirectiveBody =>
    directiveBodies.some((body) => body === value);

const plainDirectiveSchema = (name: string): DirectiveSchema => ({
    label: name,
    description: null,
    body: defaultDirectiveBody,
    placeholder: null,
    text: null,
    attributes: {},
});

const readAttributeValue = (
    attribute: DirectiveAttribute,
    source: Record<string, unknown>,
    field: AttributeValueField,
    key: string,
    manifestPath: string
): DirectiveAttribute => {
    const value = source[field];
    if (value === undefined) {
        return attribute;
    }
    if (attribute.type === "boolean") {
        if (typeof value !== "boolean") {
            throw new NefantarisError(
                `${manifestPath}: "${key}.${field}" must be true or false`
            );
        }
        return field === "default"
            ? { ...attribute, default: value }
            : { ...attribute, example: value };
    }
    if (typeof value !== "string" || !isValidAttributeValue(attribute, value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.${field}" ${attributeValueRule(attribute)}`
        );
    }
    return field === "default"
        ? { ...attribute, default: value }
        : { ...attribute, example: value };
};

const readAttributeShape = (
    source: Record<string, unknown>,
    type: AttributeType,
    key: string,
    manifestPath: string
): DirectiveAttribute => {
    const common: AttributeCommon = {
        label: readRequiredText(source, "label", key, manifestPath),
        description: readOptionalText(source, "description", key, manifestPath),
        required: readOptionalFlag(source, "required", key, manifestPath),
    };
    const unset = { default: null, example: null };
    if (type === "text") {
        return {
            type,
            ...common,
            multiline: readOptionalFlag(source, "multiline", key, manifestPath),
            ...unset,
        };
    }
    if (type === "select") {
        return {
            type,
            ...common,
            options: readOptionList(
                source.options,
                `${key}.options`,
                ["value", "label"],
                manifestPath
            ).map(({ value, label }) => ({ value, label })),
            ...unset,
        };
    }
    if (type === "image") {
        return {
            type,
            ...common,
            alt: readOptionalText(source, "alt", key, manifestPath),
            ...unset,
        };
    }
    return { type, ...common, ...unset };
};

const readAttribute = (
    source: unknown,
    key: string,
    manifestPath: string
): DirectiveAttribute => {
    if (!isJsonObject(source)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an object`
        );
    }
    if (!isAttributeType(source.type)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.type" must be one of ${quotedList(attributeTypes)}`
        );
    }
    const { type } = source;
    assertKnownKeys(
        source,
        key,
        [...commonAttributeKeys, ...attributeTypeKeys[type]],
        manifestPath
    );
    const withDefault = readAttributeValue(
        readAttributeShape(source, type, key, manifestPath),
        source,
        "default",
        key,
        manifestPath
    );
    return readAttributeValue(
        withDefault,
        source,
        "example",
        key,
        manifestPath
    );
};

const assertAltPairs = (
    attributes: Record<string, DirectiveAttribute>,
    key: string,
    manifestPath: string
): void => {
    const pairedBy = new Map<string, string>();
    for (const [name, attribute] of Object.entries(attributes)) {
        if (attribute.type !== "image" || attribute.alt === null) {
            continue;
        }
        const altKey = `${key}.${name}.alt`;
        const partner = Object.hasOwn(attributes, attribute.alt)
            ? attributes[attribute.alt]
            : undefined;
        if (partner === undefined) {
            throw new NefantarisError(
                `${manifestPath}: "${altKey}" is "${attribute.alt}", which "${key}" does not declare`
            );
        }
        if (partner.type !== "text") {
            throw new NefantarisError(
                `${manifestPath}: "${altKey}" is "${attribute.alt}", a "${partner.type}" attribute — alt text needs a "text" attribute`
            );
        }
        const earlier = pairedBy.get(attribute.alt);
        if (earlier !== undefined) {
            throw new NefantarisError(
                `${manifestPath}: "${altKey}" is "${attribute.alt}", which "${key}.${earlier}.alt" already names`
            );
        }
        pairedBy.set(attribute.alt, name);
    }
};

const readAttributes = (
    value: unknown,
    key: string,
    manifestPath: string
): Record<string, DirectiveAttribute> => {
    const attributes: Record<string, DirectiveAttribute> = {};
    for (const [name, source] of Object.entries(
        readManifestMap(value, key, manifestPath)
    )) {
        const attributeKey = `${key}.${name}`;
        assertComponentName(name, attributeKey, manifestPath);
        attributes[name] = readAttribute(source, attributeKey, manifestPath);
    }
    assertAltPairs(attributes, key, manifestPath);
    return attributes;
};

const readBody = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string
): DirectiveBody => {
    if (source.body === undefined) {
        return defaultDirectiveBody;
    }
    if (!isDirectiveBody(source.body)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.body" must be one of ${quotedList(directiveBodies)}`
        );
    }
    return source.body;
};

const readPlaceholder = (
    source: Record<string, unknown>,
    body: DirectiveBody,
    key: string,
    manifestPath: string
): string | null => {
    const placeholder = readOptionalText(
        source,
        "placeholder",
        key,
        manifestPath
    );
    if (placeholder !== null && body !== "markdown") {
        throw new NefantarisError(
            `${manifestPath}: "${key}.placeholder" needs "body": "markdown" — a block without a body has nothing to fill`
        );
    }
    return placeholder;
};

const readText = (
    source: Record<string, unknown>,
    body: DirectiveBody,
    key: string,
    manifestPath: string
): DirectiveText | null => {
    const { text } = source;
    if (text === undefined) {
        return null;
    }
    const textKey = `${key}.text`;
    if (body !== "none") {
        throw new NefantarisError(
            `${manifestPath}: "${textKey}" needs "body": "none" — a block with a body is written as a container, and its text is the body`
        );
    }
    if (!isJsonObject(text)) {
        throw new NefantarisError(
            `${manifestPath}: "${textKey}" must be an object with a "label"`
        );
    }
    assertKnownKeys(text, textKey, textKeys, manifestPath);
    return {
        label: readRequiredText(text, "label", textKey, manifestPath),
        description: readOptionalText(
            text,
            "description",
            textKey,
            manifestPath
        ),
        required: readOptionalFlag(text, "required", textKey, manifestPath),
    };
};

const readSchema = (
    source: Record<string, unknown>,
    name: string,
    key: string,
    manifestPath: string
): DirectiveSchema => {
    assertKnownKeys(source, key, directiveKeys, manifestPath);
    const body = readBody(source, key, manifestPath);
    return {
        label: readOptionalText(source, "label", key, manifestPath) ?? name,
        description: readOptionalText(source, "description", key, manifestPath),
        body,
        placeholder: readPlaceholder(source, body, key, manifestPath),
        text: readText(source, body, key, manifestPath),
        attributes: readAttributes(
            source.attributes,
            `${key}.attributes`,
            manifestPath
        ),
    };
};

const readPath = (
    entry: unknown,
    key: string,
    manifestPath: string,
    rootDir: string
): string => {
    const path = isJsonObject(entry) ? entry.path : entry;
    const pathKey = isJsonObject(entry) ? `${key}.path` : key;
    if (typeof path !== "string" || path === "") {
        throw new NefantarisError(
            `${manifestPath}: "${pathKey}" must be a non-empty string`
        );
    }
    return readContainedPath(path, pathKey, manifestPath, rootDir);
};

export const readDirectives = (
    value: unknown,
    mapKey: string,
    manifestPath: string,
    rootDir: string
): Directives => {
    const directives: Directives = { paths: {}, schemas: {} };
    for (const [name, entry] of Object.entries(
        readManifestMap(value, mapKey, manifestPath)
    )) {
        const key = `${mapKey}.${name}`;
        assertComponentName(name, key, manifestPath);
        if (!isJsonObject(entry) && typeof entry !== "string") {
            throw new NefantarisError(
                `${manifestPath}: "${key}" must be a path or an object with a "path"`
            );
        }
        directives.paths[name] = readPath(entry, key, manifestPath, rootDir);
        directives.schemas[name] = isJsonObject(entry)
            ? readSchema(entry, name, key, manifestPath)
            : plainDirectiveSchema(name);
    }
    return directives;
};
