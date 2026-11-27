import type { DirectiveAttributes } from "./attributes.js";
import type { DirectiveSchema } from "./schema.js";

const shortestContainerFence = 3;

const containerFencePattern = /^[ \t]*(:{3,})/gm;

const escapeAttributeValue = (value: string): string =>
    value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

export const escapeLabel = (text: string): string =>
    text.replaceAll(/[\\[\]]/g, (character) => `\\${character}`);

const inlineLabel = (text: string | null): string =>
    text === null ? "" : `[${escapeLabel(text)}]`;

const attributeList = (attributes: DirectiveAttributes): string => {
    const entries = Object.entries(attributes);
    return entries.length === 0
        ? ""
        : `{${entries
              .map(
                  ([name, value]) => `${name}="${escapeAttributeValue(value)}"`
              )
              .join(" ")}}`;
};

const longestInnerFence = (body: string): number =>
    Math.max(
        0,
        ...[...body.matchAll(containerFencePattern)].map(
            (match) => match[1]?.length ?? 0
        )
    );

export const directiveSource = (
    name: string,
    schema: DirectiveSchema,
    attributes: DirectiveAttributes,
    body: string,
    text: string | null = null
): string => {
    const opening = `${name}${attributeList(attributes)}`;
    if (schema.body === "none") {
        return `::${name}${inlineLabel(text)}${attributeList(attributes)}\n`;
    }
    const fence = ":".repeat(
        Math.max(shortestContainerFence, longestInnerFence(body) + 1)
    );
    return `${fence}${opening}\n${body.trimEnd()}\n${fence}\n`;
};
