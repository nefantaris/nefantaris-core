type Span = { start: number; end: number };

type Entry = { key: string | undefined; value: Span };

type Container = { entries: Entry[]; end: number };

const defaultIndentUnit = "    ";

const whitespacePattern = /\s/;
const scalarEndPattern = /[\s,\]}]/;

const skipWhitespace = (text: string, index: number): number => {
    let position = index;
    while (position < text.length && whitespacePattern.test(text[position])) {
        position += 1;
    }
    return position;
};

const stringEnd = (text: string, index: number): number => {
    let position = index + 1;
    while (text[position] !== '"') {
        position += text[position] === "\\" ? 2 : 1;
    }
    return position + 1;
};

const valueEnd = (text: string, index: number): number => {
    const character = text[index];
    if (character === '"') {
        return stringEnd(text, index);
    }
    if (character === "{" || character === "[") {
        return scanContainer(text, index).end;
    }
    let position = index;
    while (position < text.length && !scalarEndPattern.test(text[position])) {
        position += 1;
    }
    return position;
};

const scanContainer = (text: string, open: number): Container => {
    const isObject = text[open] === "{";
    const close = isObject ? "}" : "]";
    const entries: Entry[] = [];
    let position = skipWhitespace(text, open + 1);
    while (text[position] !== close) {
        let key: string | undefined;
        if (isObject) {
            const keyEnd = stringEnd(text, position);
            key = String(JSON.parse(text.slice(position, keyEnd)));
            position = skipWhitespace(text, skipWhitespace(text, keyEnd) + 1);
        }
        const end = valueEnd(text, position);
        entries.push({ key, value: { start: position, end } });
        position = skipWhitespace(text, end);
        if (text[position] === ",") {
            position = skipWhitespace(text, position + 1);
        }
    }
    return { entries, end: position + 1 };
};

const lineIndent = (text: string, index: number): string => {
    const lineStart = text.lastIndexOf("\n", index - 1) + 1;
    return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? "";
};

const indentUnitOf = (text: string): string =>
    /\n([ \t]+)\S/.exec(text)?.[1] ?? defaultIndentUnit;

const lineEndingOf = (text: string): string =>
    text.includes("\r\n") ? "\r\n" : "\n";

const blockJson = (
    value: unknown,
    indent: string,
    unit: string,
    lineEnding: string
): string =>
    JSON.stringify(value, null, unit)
        .split("\n")
        .join(`${lineEnding}${indent}`);

const inlineJson = (value: unknown): string => {
    if (Array.isArray(value)) {
        return `[${value.map(inlineJson).join(", ")}]`;
    }
    if (typeof value === "object" && value !== null) {
        return `{ ${Object.entries(value)
            .map(
                ([key, entry]) => `${JSON.stringify(key)}: ${inlineJson(entry)}`
            )
            .join(", ")} }`;
    }
    return JSON.stringify(value);
};

const splice = (text: string, span: Span, replacement: string): string =>
    `${text.slice(0, span.start)}${replacement}${text.slice(span.end)}`;

const insertAt = (text: string, index: number, insertion: string): string =>
    splice(text, { start: index, end: index }, insertion);

export const appendToTopLevelArray = (
    text: string,
    key: string,
    item: unknown
): string => {
    const unit = indentUnitOf(text);
    const lineEnding = lineEndingOf(text);
    const root = scanContainer(text, skipWhitespace(text, 0));
    const member = root.entries.find((entry) => entry.key === key);
    if (member === undefined) {
        const memberText = `${unit}${JSON.stringify(key)}: [${lineEnding}${unit}${unit}${blockJson(item, `${unit}${unit}`, unit, lineEnding)}${lineEnding}${unit}]`;
        const last = root.entries.at(-1);
        return last === undefined
            ? splice(
                  text,
                  { start: skipWhitespace(text, 0), end: root.end },
                  `{${lineEnding}${memberText}${lineEnding}}`
              )
            : insertAt(text, last.value.end, `,${lineEnding}${memberText}`);
    }
    const array = scanContainer(text, member.value.start);
    const last = array.entries.at(-1);
    const memberIndent = lineIndent(text, member.value.start);
    if (last === undefined) {
        const elementIndent = `${memberIndent}${unit}`;
        return splice(
            text,
            member.value,
            `[${lineEnding}${elementIndent}${blockJson(item, elementIndent, unit, lineEnding)}${lineEnding}${memberIndent}]`
        );
    }
    if (!text.slice(member.value.start, member.value.end).includes("\n")) {
        return insertAt(text, last.value.end, `, ${inlineJson(item)}`);
    }
    const elementIndent = lineIndent(text, last.value.start);
    return insertAt(
        text,
        last.value.end,
        `,${lineEnding}${elementIndent}${blockJson(item, elementIndent, unit, lineEnding)}`
    );
};

export const removeFromTopLevelArray = (
    text: string,
    key: string,
    index: number
): string => {
    const root = scanContainer(text, skipWhitespace(text, 0));
    const member = root.entries.find((entry) => entry.key === key);
    if (member === undefined) {
        return text;
    }
    const array = scanContainer(text, member.value.start);
    const removed = array.entries[index];
    if (removed === undefined) {
        return text;
    }
    if (array.entries.length === 1) {
        return splice(text, member.value, "[]");
    }
    const previous = array.entries[index - 1];
    const next = array.entries[index + 1];
    if (previous !== undefined) {
        return splice(
            text,
            { start: previous.value.end, end: removed.value.end },
            ""
        );
    }
    return next === undefined
        ? text
        : splice(
              text,
              { start: removed.value.start, end: next.value.start },
              ""
          );
};

export const replaceInTopLevelArray = (
    text: string,
    key: string,
    index: number,
    item: unknown
): string => {
    const root = scanContainer(text, skipWhitespace(text, 0));
    const member = root.entries.find((entry) => entry.key === key);
    if (member === undefined) {
        return text;
    }
    const array = scanContainer(text, member.value.start);
    const replaced = array.entries[index];
    if (replaced === undefined) {
        return text;
    }
    const isInline = !text
        .slice(member.value.start, member.value.end)
        .includes("\n");
    return splice(
        text,
        replaced.value,
        isInline
            ? inlineJson(item)
            : blockJson(
                  item,
                  lineIndent(text, replaced.value.start),
                  indentUnitOf(text),
                  lineEndingOf(text)
              )
    );
};
