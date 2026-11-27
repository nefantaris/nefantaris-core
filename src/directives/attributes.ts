import { isOffered, offeredList } from "../options.js";
import {
    isRouteOrUrl,
    isSitePathOrHttpsUrl,
    routeOrUrlRule,
    sitePathOrHttpsRule,
} from "../siteUrl.js";
import type { DirectiveAttribute, DirectiveSchema } from "./schema.js";

export type DirectiveAttributes = Record<string, string>;

const bareFlag = "";
const booleanValues = ["true", "false"];

export const isValidAttributeValue = (
    attribute: DirectiveAttribute,
    value: string
): boolean => {
    if (attribute.type === "select") {
        return isOffered(attribute.options, value);
    }
    if (attribute.type === "boolean") {
        return value === bareFlag || booleanValues.includes(value);
    }
    if (attribute.type === "image") {
        return isSitePathOrHttpsUrl(value);
    }
    if (attribute.type === "url") {
        return isRouteOrUrl(value);
    }
    return true;
};

export const attributeValueRule = (attribute: DirectiveAttribute): string => {
    if (attribute.type === "select") {
        return `must be one of ${offeredList(attribute.options)}`;
    }
    if (attribute.type === "boolean") {
        return 'must be "true" or "false"';
    }
    if (attribute.type === "image") {
        return sitePathOrHttpsRule;
    }
    if (attribute.type === "url") {
        return routeOrUrlRule;
    }
    return "must be text";
};

const renderedValue = (
    attribute: DirectiveAttribute,
    authored: string | undefined
): string | undefined => {
    if (authored === undefined) {
        return attribute.default === null
            ? undefined
            : String(attribute.default);
    }
    return attribute.type === "boolean" && authored === bareFlag
        ? "true"
        : authored;
};

export const renderedAttributes = (
    schema: DirectiveSchema | undefined,
    authored: DirectiveAttributes
): DirectiveAttributes => {
    if (schema === undefined) {
        return authored;
    }
    const rendered: DirectiveAttributes = { ...authored };
    for (const [name, attribute] of Object.entries(schema.attributes)) {
        const value = renderedValue(
            attribute,
            Object.hasOwn(authored, name) ? authored[name] : undefined
        );
        if (value !== undefined) {
            rendered[name] = value;
        }
    }
    return rendered;
};
