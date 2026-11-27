import {
    customPropertyDeclarations,
    isLayered,
    type CustomPropertyDeclaration,
} from "../cssDeclarations.js";
import type { Mode } from "../modes.js";
import {
    settingCssProperty,
    type SettingDefinition,
    type SettingDefinitions,
} from "./definitions.js";

export type DefaultDrift = {
    setting: string;
    property: string;
    mode: Mode;
    declared: string;
    expected: string;
    line: number;
};

type ModeRule = { mode: Mode; declaration: CustomPropertyDeclaration };

const themePreludePattern = /^@theme\b/;
const layerPreludePattern = /^@layer\b/;
const screenMediaPattern = /^@media\s+(?:only\s+)?screen$/i;
const lightSelectorPattern = /^(?::root|html)$/;
const darkSelectorPattern =
    /^(?::root|html)?(?::where\()?\[data-mode=(["']?)dark\1\]\)?$/;
const hexPattern = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const importantPattern = /\s*!important$/i;
const opaqueAlpha = "ff";

const isPassthroughPrelude = (prelude: string): boolean =>
    themePreludePattern.test(prelude) ||
    layerPreludePattern.test(prelude) ||
    screenMediaPattern.test(prelude);

const selectorList = (prelude: string): string[] =>
    prelude.split(",").map((selector) => selector.replaceAll(/\s+/g, ""));

const ruleMode = (enclosing: string[]): Mode | undefined => {
    const innermost = enclosing.at(-1);
    if (innermost === undefined || !isLayered(enclosing)) {
        return undefined;
    }
    const outer = enclosing.slice(0, -1);
    if (!outer.every(isPassthroughPrelude)) {
        return undefined;
    }
    if (themePreludePattern.test(innermost)) {
        return "light";
    }
    if (innermost.startsWith("@")) {
        return undefined;
    }
    const selectors = selectorList(innermost);
    if (selectors.some((selector) => darkSelectorPattern.test(selector))) {
        return "dark";
    }
    return selectors.some((selector) => lightSelectorPattern.test(selector))
        ? "light"
        : undefined;
};

const expandedHex = (hex: string): string => {
    const digits = hex.slice(1).toLowerCase();
    const full =
        digits.length <= 4
            ? [...digits].map((digit) => `${digit}${digit}`).join("")
            : digits;
    return full.length === 8 && full.endsWith(opaqueAlpha)
        ? `#${full.slice(0, 6)}`
        : `#${full}`;
};

const normalizedValue = (value: string): string =>
    value
        .replace(importantPattern, "")
        .replaceAll("'", '"')
        .replaceAll(/\s*,\s*/g, ", ")
        .replaceAll(/\s+/g, " ")
        .trim();

const comparableValue = (
    definition: SettingDefinition,
    value: string
): string | undefined => {
    const normalized = normalizedValue(value);
    if (definition.type === "color") {
        return hexPattern.test(normalized)
            ? expandedHex(normalized)
            : undefined;
    }
    return normalized === "" || normalized.includes("(")
        ? undefined
        : normalized;
};

const defaultValue = (
    definition: SettingDefinition,
    mode: Mode
): string | undefined => {
    if (definition.type === "color") {
        return definition.default[mode];
    }
    if (definition.type === "select") {
        const option = definition.options.find(
            ({ value }) => value === definition.default
        );
        return option?.css ?? option?.value;
    }
    return undefined;
};

const modeRules = (css: string, modes: Mode[]): Map<string, ModeRule[]> => {
    const rules = new Map<string, ModeRule[]>();
    for (const declaration of customPropertyDeclarations(css)) {
        const mode = ruleMode(declaration.enclosing);
        if (mode === undefined || !modes.includes(mode)) {
            continue;
        }
        rules.set(declaration.property, [
            ...(rules.get(declaration.property) ?? []),
            { mode, declaration },
        ]);
    }
    return rules;
};

const settingDrift = (
    setting: string,
    definition: SettingDefinition,
    rules: ModeRule[]
): DefaultDrift[] =>
    rules.flatMap(({ mode, declaration }) => {
        const declared = comparableValue(definition, declaration.value);
        const expected = defaultValue(definition, mode);
        return declared === undefined ||
            expected === undefined ||
            declared === comparableValue(definition, expected)
            ? []
            : [
                  {
                      setting,
                      property: declaration.property,
                      mode,
                      declared: normalizedValue(declaration.value),
                      expected,
                      line: declaration.line,
                  },
              ];
    });

export const settingDefaultDrift = (
    css: string,
    definitions: SettingDefinitions,
    modes: Mode[]
): DefaultDrift[] => {
    const rules = modeRules(css, modes);
    return Object.entries(definitions).flatMap(([setting, definition]) => {
        const property = settingCssProperty(definition);
        return property === null
            ? []
            : settingDrift(setting, definition, rules.get(property) ?? []);
    });
};
