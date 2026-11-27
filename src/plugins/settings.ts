import type { SiteConfig } from "../config.js";
import type { SettingValues } from "../settings/definitions.js";
import {
    resolveSettings,
    type SettingOwner,
    type SettingProblem,
} from "../settings/resolve.js";
import type { PluginManifest } from "./manifest.js";

export type PluginSettingValues = Record<string, SettingValues>;

export type ResolvedPluginSettings = {
    values: PluginSettingValues;
    problems: SettingProblem[];
};

type PluginSettingSources = Pick<SiteConfig, "plugins" | "pluginSettings">;

export const pluginSettingsKey = (
    config: PluginSettingSources,
    name: string
): string => {
    const index = config.plugins.findIndex(
        (reference) => reference.name === name
    );
    return `plugins[${String(index)}].settings`;
};

const pluginSettingOwner = (
    config: PluginSettingSources,
    name: string
): SettingOwner => ({
    kind: "plugin",
    name,
    key: pluginSettingsKey(config, name),
});

const siteValuesFor = (
    config: PluginSettingSources,
    name: string
): Record<string, unknown> =>
    Object.hasOwn(config.pluginSettings, name)
        ? config.pluginSettings[name]
        : {};

export const resolvePluginSettings = (
    config: PluginSettingSources,
    plugins: PluginManifest[]
): ResolvedPluginSettings => {
    const values: PluginSettingValues = {};
    const problems: SettingProblem[] = [];
    for (const plugin of plugins) {
        const resolved = resolveSettings(
            plugin.settings,
            siteValuesFor(config, plugin.name),
            pluginSettingOwner(config, plugin.name)
        );
        values[plugin.name] = resolved.values;
        problems.push(...resolved.problems);
    }
    return { values, problems };
};
