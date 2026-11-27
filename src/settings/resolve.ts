import { isJsonObject } from "../narrow.js";
import { isOffered, offeredList } from "../options.js";
import { isSitePathOrHttpsUrl, sitePathOrHttpsRule } from "../siteUrl.js";
import {
    hexColorRule,
    isHexColor,
    type ColorSetting,
    type ColorValue,
    type SettingDefinition,
    type SettingDefinitions,
    type SettingValue,
    type SettingValues,
} from "./definitions.js";

export type SettingProblemKind = "unknown" | "invalid";

export type SettingProblem = {
    kind: SettingProblemKind;
    key: string;
    message: string;
};

export type ResolvedSettings = {
    values: SettingValues;
    problems: SettingProblem[];
};

export type SettingOwner = {
    kind: "theme" | "plugin";
    name: string;
    key: string;
};

type Resolution = {
    value: SettingValue;
    problems: SettingProblem[];
};

const colorModes = ["light", "dark"] as const;

export const themeSettingOwner = (themeName: string): SettingOwner => ({
    kind: "theme",
    name: themeName,
    key: "theme.settings",
});

const ownerLabel = ({ kind, name }: SettingOwner): string =>
    `${kind === "theme" ? "Theme" : "Plugin"} "${name}"`;

const defaultNote = ({ kind }: SettingOwner): string =>
    `so the ${kind}'s default is used instead`;

const invalid = (key: string, message: string): SettingProblem => ({
    kind: "invalid",
    key,
    message,
});

const describe = (value: unknown): string => JSON.stringify(value) ?? "";

const resolveColor = (
    definition: ColorSetting,
    value: unknown,
    key: string,
    note: string
): Resolution => {
    if (isHexColor(value)) {
        return { value: { light: value, dark: value }, problems: [] };
    }
    if (!isJsonObject(value)) {
        return {
            value: definition.default,
            problems: [
                invalid(
                    key,
                    `${describe(value)} is not a colour; it ${hexColorRule} or an object with "light" and "dark" colours, ${note}.`
                ),
            ],
        };
    }
    const resolved: ColorValue = { ...definition.default };
    const problems: SettingProblem[] = Object.keys(value)
        .filter((mode) => !colorModes.some((known) => known === mode))
        .map((mode) =>
            invalid(
                `${key}.${mode}`,
                `"${mode}" is not a colour mode; only "light" and "dark" are read.`
            )
        );
    for (const mode of colorModes) {
        const modeValue = value[mode];
        if (modeValue === undefined) {
            continue;
        }
        if (isHexColor(modeValue)) {
            resolved[mode] = modeValue;
            continue;
        }
        problems.push(
            invalid(
                `${key}.${mode}`,
                `${describe(modeValue)} is not a colour; it ${hexColorRule}, ${note}.`
            )
        );
    }
    return { value: resolved, problems };
};

type ScalarRule = {
    accepts: (value: unknown) => value is SettingValue;
    requirement: string;
};

const isText = (value: unknown): value is string => typeof value === "string";

const scalarRule = (
    definition: Exclude<SettingDefinition, ColorSetting>
): ScalarRule => {
    if (definition.type === "select") {
        return {
            accepts: (value): value is string =>
                isText(value) && isOffered(definition.options, value),
            requirement: `is not one of the choices ${offeredList(definition.options)}`,
        };
    }
    if (definition.type === "boolean") {
        return {
            accepts: (value): value is boolean => typeof value === "boolean",
            requirement: "must be true or false",
        };
    }
    if (definition.type === "text") {
        return { accepts: isText, requirement: "must be text" };
    }
    return {
        accepts: (value): value is string | null =>
            value === null || (isText(value) && isSitePathOrHttpsUrl(value)),
        requirement: sitePathOrHttpsRule,
    };
};

const resolveSetting = (
    definition: SettingDefinition,
    value: unknown,
    key: string,
    note: string
): Resolution => {
    if (definition.type === "color") {
        return resolveColor(definition, value, key, note);
    }
    const { accepts, requirement } = scalarRule(definition);
    if (accepts(value)) {
        return { value, problems: [] };
    }
    return {
        value: definition.default,
        problems: [invalid(key, `${describe(value)} ${requirement}, ${note}.`)],
    };
};

export const settingValueProblems = (
    definition: SettingDefinition,
    value: unknown,
    key: string
): SettingProblem[] =>
    resolveSetting(definition, value, key, "so nothing was written").problems;

const settingDefaults = (definitions: SettingDefinitions): SettingValues =>
    Object.fromEntries(
        Object.entries(definitions).map(([name, definition]) => [
            name,
            definition.default,
        ])
    );

export const resolveSettings = (
    definitions: SettingDefinitions,
    siteValues: Record<string, unknown>,
    owner: SettingOwner
): ResolvedSettings => {
    const values = settingDefaults(definitions);
    const problems: SettingProblem[] = [];
    for (const [name, value] of Object.entries(siteValues)) {
        const key = `${owner.key}.${name}`;
        const definition = Object.hasOwn(definitions, name)
            ? definitions[name]
            : undefined;
        if (definition === undefined) {
            problems.push({
                kind: "unknown",
                key,
                message: `${ownerLabel(owner)} has no "${name}" setting, so this value has no effect.`,
            });
            continue;
        }
        const resolution = resolveSetting(
            definition,
            value,
            key,
            defaultNote(owner)
        );
        values[name] = resolution.value;
        problems.push(...resolution.problems);
    }
    return { values, problems };
};
