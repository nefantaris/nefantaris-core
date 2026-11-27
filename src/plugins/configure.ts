import { readFile, writeFile } from "node:fs/promises";
import { loadSiteConfig } from "../config.js";
import { replaceInTopLevelArray } from "../jsonEdit.js";
import { NefantarisError } from "../NefantarisError.js";
import type { SettingDefinition } from "../settings/definitions.js";
import { settingValueProblems } from "../settings/resolve.js";
import { loadPlugin } from "./index.js";
import { pluginConfigEntry, type PluginReference } from "./reference.js";
import { pluginSettingsKey } from "./settings.js";

const pluginsKey = "plugins";

const parsedValue = (definition: SettingDefinition, text: string): unknown => {
    if (definition.type === "boolean") {
        return text === "true" || text === "false" ? text === "true" : text;
    }
    if (definition.type === "color" && text.trimStart().startsWith("{")) {
        try {
            return JSON.parse(text);
        } catch {
            return text;
        }
    }
    return text;
};

const entryWith = (
    reference: PluginReference,
    settings: Record<string, unknown>
): unknown => {
    if (Object.keys(settings).length === 0) {
        return pluginConfigEntry(reference);
    }
    const entry = pluginConfigEntry(reference);
    return typeof entry === "string"
        ? { name: entry, settings }
        : { ...entry, settings };
};

const writeSettings = async (
    siteDir: string,
    name: string,
    change: (
        settings: Record<string, unknown>,
        definitions: Record<string, SettingDefinition>,
        key: string
    ) => Record<string, unknown>
): Promise<string> => {
    const config = await loadSiteConfig(siteDir);
    const { configPath } = config;
    const index = config.plugins.findIndex(
        (reference) => reference.name === name
    );
    const reference = config.plugins[index];
    if (reference === undefined) {
        throw new NefantarisError(
            `${configPath} does not enable "${name}" — run: nef plugins add ${name}`
        );
    }
    const plugin = await loadPlugin(siteDir, reference, [siteDir]);
    const current = Object.hasOwn(config.pluginSettings, name)
        ? config.pluginSettings[name]
        : {};
    const next = change(
        current,
        plugin.settings,
        pluginSettingsKey(config, name)
    );
    await writeFile(
        configPath,
        replaceInTopLevelArray(
            await readFile(configPath, "utf8"),
            pluginsKey,
            index,
            entryWith(reference, next)
        )
    );
    return configPath;
};

const definitionFor = (
    definitions: Record<string, SettingDefinition>,
    pluginName: string,
    setting: string
): SettingDefinition => {
    const definition = Object.hasOwn(definitions, setting)
        ? definitions[setting]
        : undefined;
    if (definition === undefined) {
        throw new NefantarisError(
            `Plugin "${pluginName}" has no "${setting}" setting${Object.keys(definitions).length === 0 ? "" : ` — it declares ${Object.keys(definitions).join(", ")}`}`
        );
    }
    return definition;
};

export const setPluginSetting = async (
    siteDir: string,
    name: string,
    setting: string,
    text: string
): Promise<void> => {
    const configPath = await writeSettings(
        siteDir,
        name,
        (settings, definitions, key) => {
            const definition = definitionFor(definitions, name, setting);
            const value = parsedValue(definition, text);
            const [problem] = settingValueProblems(
                definition,
                value,
                `${key}.${setting}`
            );
            if (problem !== undefined) {
                throw new NefantarisError(
                    `"${problem.key}": ${problem.message}`
                );
            }
            return { ...settings, [setting]: value };
        }
    );
    console.log(`Set "${setting}" for "${name}" in ${configPath}`);
};

export const unsetPluginSetting = async (
    siteDir: string,
    name: string,
    setting: string
): Promise<void> => {
    const configPath = await writeSettings(siteDir, name, (settings) =>
        Object.fromEntries(
            Object.entries(settings).filter(([key]) => key !== setting)
        )
    );
    console.log(`Removed "${setting}" for "${name}" from ${configPath}`);
};
