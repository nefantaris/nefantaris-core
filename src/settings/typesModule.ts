import { optionValues } from "../options.js";
import type { SettingDefinition, SettingDefinitions } from "./definitions.js";

export const themeSettingsModuleName = "themeSettings";

const valueType = (definition: SettingDefinition): string => {
    if (definition.type === "color") {
        return "{ light: string; dark: string }";
    }
    if (definition.type === "select") {
        return optionValues(definition.options)
            .map((value) => JSON.stringify(value))
            .join(" | ");
    }
    if (definition.type === "boolean") {
        return "boolean";
    }
    if (definition.type === "text") {
        return "string";
    }
    return "string | null";
};

export const themeSettingsModuleSource = (
    definitions: SettingDefinitions
): string => {
    const entries = Object.entries(definitions);
    if (entries.length === 0) {
        return "export type ThemeSettings = Record<never, never>;\n";
    }
    return [
        "export type ThemeSettings = {",
        ...entries.map(
            ([name, definition]) => `    ${name}: ${valueType(definition)};`
        ),
        "};",
        "",
    ].join("\n");
};
