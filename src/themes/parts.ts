import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
    assertKnownKeys,
    readManifestMap,
    readOptionalText,
    readRequiredText,
} from "../manifest.js";
import { NefantarisError } from "../NefantarisError.js";
import { isJsonObject } from "../narrow.js";

export type ThemePart = {
    label: string;
    description: string | null;
};

export type ThemeParts = Record<string, ThemePart>;

export type PartAdvice = {
    rule: "parts/unmarked" | "parts/undeclared";
    file: string;
    part: string;
    message: string;
};

export type PartReference = {
    part: string;
    line: number;
};

export const partAttribute = "data-part";

const partNamePattern = /^[a-z][a-z0-9-]*$/;

const partKeys = ["label", "description"];

const partMarkingPattern =
    /["']?data-part["']?\s*[=:]\s*\{?\s*(["'`])([^"'`]*)\1/g;

const partSelectorPattern =
    /\[\s*data-part\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]"']+))\s*(?:[iIsS]\s*)?\]/g;

const cssCommentPattern = /\/\*[\s\S]*?\*\//g;

const readPart = (
    source: unknown,
    key: string,
    manifestPath: string
): ThemePart => {
    if (!isJsonObject(source)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an object with a "label"`
        );
    }
    assertKnownKeys(source, key, partKeys, manifestPath);
    return {
        label: readRequiredText(source, "label", key, manifestPath),
        description: readOptionalText(source, "description", key, manifestPath),
    };
};

export const readThemeParts = (
    value: unknown,
    manifestPath: string
): ThemeParts => {
    const parts: ThemeParts = {};
    for (const [name, source] of Object.entries(
        readManifestMap(value, "parts", manifestPath)
    )) {
        const key = `parts.${name}`;
        if (!partNamePattern.test(name)) {
            throw new NefantarisError(
                `${manifestPath}: "${key}" must start with a lowercase letter and use only lowercase letters, digits, and hyphens, such as "site-header"`
            );
        }
        parts[name] = readPart(source, key, manifestPath);
    }
    return parts;
};

export const partsMarkedIn = (source: string): string[] => [
    ...new Set(
        [...source.matchAll(partMarkingPattern)].flatMap((match) =>
            match[2] === undefined || match[2] === "" ? [] : [match[2]]
        )
    ),
];

export const partAdvice = async (
    themeDir: string,
    sourceFiles: string[],
    parts: ThemeParts
): Promise<PartAdvice[]> => {
    const declared = Object.keys(parts);
    const marked = new Set<string>();
    const advice: PartAdvice[] = [];
    for (const file of sourceFiles) {
        const source = await readFile(join(themeDir, file), "utf8");
        for (const part of partsMarkedIn(source)) {
            marked.add(part);
            if (!declared.includes(part)) {
                advice.push({
                    rule: "parts/undeclared",
                    file,
                    part,
                    message: `${partAttribute}="${part}" is not declared in theme.json "parts", so the editor's Style panel does not offer it`,
                });
            }
        }
    }
    for (const part of declared.filter((name) => !marked.has(name))) {
        advice.push({
            rule: "parts/unmarked",
            file: "theme.json",
            part,
            message: `"parts.${part}" is declared, but no source file marks an element with ${partAttribute}="${part}"`,
        });
    }
    return advice;
};

const blankedComments = (stylesheet: string): string =>
    stylesheet.replace(cssCommentPattern, (comment) =>
        comment.replace(/[^\n]/g, " ")
    );

const lineAt = (text: string, index: number): number =>
    text.slice(0, index).split("\n").length;

export const partsTargetedIn = (stylesheet: string): PartReference[] => {
    const text = blankedComments(stylesheet);
    return [...text.matchAll(partSelectorPattern)].flatMap((match) => {
        const part = match[1] ?? match[2] ?? match[3];
        return part === undefined
            ? []
            : [{ part, line: lineAt(text, match.index) }];
    });
};
