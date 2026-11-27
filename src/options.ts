import { assertKnownKeys, quotedList, readRequiredText } from "./manifest.js";
import { NefantarisError } from "./NefantarisError.js";
import { isJsonObject } from "./narrow.js";

export type ChoiceOption = { value: string; label: string };

export type ReadOption = ChoiceOption & {
    key: string;
    source: Record<string, unknown>;
};

export const readOptionList = (
    value: unknown,
    key: string,
    allowedKeys: string[],
    manifestPath: string
): ReadOption[] => {
    if (!Array.isArray(value) || value.length === 0) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be a non-empty array of { "value", "label" } objects`
        );
    }
    const options: ReadOption[] = [];
    value.forEach((entry: unknown, index) => {
        const optionKey = `${key}[${String(index)}]`;
        if (!isJsonObject(entry)) {
            throw new NefantarisError(
                `${manifestPath}: "${optionKey}" must be an object`
            );
        }
        assertKnownKeys(entry, optionKey, allowedKeys, manifestPath);
        const optionValue = readRequiredText(
            entry,
            "value",
            optionKey,
            manifestPath
        );
        const earlier = options.findIndex(
            (option) => option.value === optionValue
        );
        if (earlier !== -1) {
            throw new NefantarisError(
                `${manifestPath}: "${optionKey}.value" is "${optionValue}", which "${key}[${String(earlier)}]" already uses`
            );
        }
        options.push({
            key: optionKey,
            source: entry,
            value: optionValue,
            label: readRequiredText(entry, "label", optionKey, manifestPath),
        });
    });
    return options;
};

export const optionValues = (options: ChoiceOption[]): string[] =>
    options.map((option) => option.value);

export const isOffered = (options: ChoiceOption[], value: unknown): boolean =>
    options.some((option) => option.value === value);

export const offeredList = (options: ChoiceOption[]): string =>
    quotedList(optionValues(options));
