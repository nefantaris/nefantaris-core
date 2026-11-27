import type { DirectiveSchemas } from "./directives/schema.js";
import { NefantarisError } from "./NefantarisError.js";
import type { PluginManifest } from "./plugins/manifest.js";
import type { PluginSettingValues } from "./plugins/settings.js";
import type { SettingValues } from "./settings/definitions.js";
import type { ThemeManifest } from "./themes/manifest.js";

export type SiteBlocks = {
    schemas: DirectiveSchemas;
    plugins: Record<string, string>;
};

export const pluginSourcesDirName = "plugins";

const pluginModuleSpecifier = (pluginName: string, path: string): string =>
    `../${pluginSourcesDirName}/${pluginName}/${path.replace(/\.[jt]sx?$/, "")}`;

export const siteBlocks = (
    manifest: ThemeManifest,
    plugins: PluginManifest[]
): SiteBlocks => {
    const blocks: SiteBlocks = {
        schemas: { ...manifest.directiveSchemas },
        plugins: {},
    };
    for (const plugin of plugins) {
        for (const [name, schema] of Object.entries(plugin.directiveSchemas)) {
            const owner = Object.hasOwn(blocks.plugins, name)
                ? blocks.plugins[name]
                : undefined;
            if (owner !== undefined) {
                throw new NefantarisError(
                    `Plugins "${owner}" and "${plugin.name}" both provide the block "${name}" — enable only one of them`
                );
            }
            if (Object.hasOwn(blocks.schemas, name)) {
                throw new NefantarisError(
                    `Plugin "${plugin.name}" provides the block "${name}", which theme "${manifest.name}" also provides — a block name can come from only one of them`
                );
            }
            blocks.schemas[name] = schema;
            blocks.plugins[name] = plugin.name;
        }
    }
    return blocks;
};

export const pluginBlockModules = (
    plugins: PluginManifest[]
): Record<string, string> =>
    Object.fromEntries(
        plugins.flatMap((plugin) =>
            Object.entries(plugin.directives).map(([name, path]) => [
                name,
                pluginModuleSpecifier(plugin.name, path),
            ])
        )
    );

export const pluginSettingsByBlock = (
    blocks: SiteBlocks,
    values: PluginSettingValues
): Record<string, SettingValues> =>
    Object.fromEntries(
        Object.entries(blocks.plugins).map(([block, plugin]) => [
            block,
            values[plugin] ?? {},
        ])
    );

export const blockOwner = (blocks: SiteBlocks, name: string): string | null =>
    Object.hasOwn(blocks.plugins, name) ? blocks.plugins[name] : null;
