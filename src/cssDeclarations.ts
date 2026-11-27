export type CustomPropertyDeclaration = {
    property: string;
    value: string;
    line: number;
    enclosing: string[];
};

const commentPattern = /\/\*[\s\S]*?\*\//g;
const customPropertyPattern =
    /^\s*(--(?:[A-Za-z0-9_-]+(?:-\*)?|\*))\s*:([\s\S]*)$/;
const layeringPreludePattern = /^@(?:layer|theme)\b/;
const themePreludePattern = /^@theme\b/;
const printMediaPattern = /^@media\s+(?:only\s+)?print\b/i;

const blankedComments = (css: string): string =>
    css.replace(commentPattern, (comment) => comment.replace(/[^\n]/g, " "));

const lineAt = (text: string, index: number): number =>
    text.slice(0, index).split("\n").length;

const quotedEnd = (text: string, start: number): number => {
    const quote = text[start];
    let position = start + 1;
    while (position < text.length && text[position] !== quote) {
        position += text[position] === "\\" ? 2 : 1;
    }
    return position;
};

export const customPropertyDeclarations = (
    css: string
): CustomPropertyDeclaration[] => {
    const text = blankedComments(css);
    const declarations: CustomPropertyDeclaration[] = [];
    const enclosing: string[] = [];
    let segmentStart = 0;
    const readSegment = (end: number): void => {
        const match = customPropertyPattern.exec(text.slice(segmentStart, end));
        if (match?.[1] !== undefined && enclosing.length > 0) {
            const offset = text.slice(segmentStart).search(/\S/);
            declarations.push({
                property: match[1],
                value: (match[2] ?? "").trim(),
                line: lineAt(text, segmentStart + offset),
                enclosing: [...enclosing],
            });
        }
    };
    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (character === '"' || character === "'") {
            index = quotedEnd(text, index);
        } else if (character === "{") {
            enclosing.push(text.slice(segmentStart, index).trim());
            segmentStart = index + 1;
        } else if (character === "}") {
            readSegment(index);
            enclosing.pop();
            segmentStart = index + 1;
        } else if (character === ";") {
            readSegment(index);
            segmentStart = index + 1;
        }
    }
    return declarations;
};

export const isLayered = (enclosing: string[]): boolean =>
    enclosing.some((prelude) => layeringPreludePattern.test(prelude));

export const isInTheme = (enclosing: string[]): boolean =>
    enclosing.some((prelude) => themePreludePattern.test(prelude));

export const isPrintOnly = (enclosing: string[]): boolean =>
    enclosing.some((prelude) => printMediaPattern.test(prelude));
