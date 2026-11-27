import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resolveAppearance } from "../appearance.js";
import { blockOwner, siteBlocks } from "../blocks.js";
import { publicInventory, type PublicInventory } from "../check/siteFiles.js";
import type { NavItem, SiteConfig } from "../config.js";
import type { DirectiveSchema } from "../directives/schema.js";
import type { Mode, ModeSettings } from "../modes.js";
import { NefantarisError } from "../NefantarisError.js";
import { summarizeHeadTags, type HeadTagSummary } from "../plugins/head.js";
import { loadPlugin } from "../plugins/index.js";
import type { PluginManifest } from "../plugins/manifest.js";
import { pluginNames, type PluginReference } from "../plugins/reference.js";
import {
    resolvePluginSettings,
    type PluginSettingValues,
} from "../plugins/settings.js";
import type {
    SettingDefinitions,
    SettingValues,
} from "../settings/definitions.js";
import { sourceConfigEntry } from "../sources/reference.js";
import { themeBreakpoints, type Breakpoint } from "../themes/breakpoints.js";
import { childThemeDirFor, collectThemeFiles } from "../themes/files.js";
import {
    requiredPluginNames,
    themeStylesheetFileName,
    type ThemeManifest,
} from "../themes/manifest.js";
import type { ThemeParts } from "../themes/parts.js";
import { loadSiteManifest } from "./prepareSite.js";

export type ThemeInspection = {
    name: string;
    source: string;
    version: string;
    dir: string;
    files: string[];
    overrides: string[];
};

export type ModeInspection = ModeSettings & { declared: Mode[] };

export type PluginInspection = {
    name: string;
    source: string | null;
    version: string | null;
    requiredByTheme: boolean;
    error: string | null;
    blocks: string[];
    settings: SettingDefinitions;
    settingValues: SettingValues;
    head: HeadTagSummary[];
    functions: string[];
};

export type BlockInspection = DirectiveSchema & { plugin: string | null };

type InspectedPlugin = {
    reference: PluginReference;
    plugin: PluginManifest | undefined;
    error: string | null;
};

export type SiteInspection = {
    contract: number;
    site: {
        name: string;
        url?: string;
        image?: string;
        lang?: string;
        nav: NavItem[];
        plugins: string[];
    };
    templates: string[];
    directives: string[];
    directiveSchemas: Record<string, BlockInspection>;
    plugins: string[];
    pluginDetails: PluginInspection[];
    modes: ModeInspection;
    settings: SettingDefinitions;
    settingValues: SettingValues;
    parts: ThemeParts;
    breakpoints: Breakpoint[];
    theme: ThemeInspection;
    public: PublicInventory;
};

const inspectTheme = async (
    siteDir: string,
    config: SiteConfig,
    manifest: ThemeManifest
): Promise<ThemeInspection> => {
    const childThemeDir = childThemeDirFor(siteDir);
    return {
        name: manifest.name,
        ...sourceConfigEntry(config.theme),
        dir: manifest.themeDir,
        files: await collectThemeFiles(manifest.themeDir),
        overrides: existsSync(childThemeDir)
            ? await collectThemeFiles(childThemeDir)
            : [],
    };
};

const inspectBreakpoints = async (
    siteDir: string,
    manifest: ThemeManifest
): Promise<Breakpoint[]> => {
    const childStylesheet = join(
        childThemeDirFor(siteDir),
        themeStylesheetFileName
    );
    const stylesheet = existsSync(childStylesheet)
        ? childStylesheet
        : join(manifest.themeDir, themeStylesheetFileName);
    return themeBreakpoints(await readFile(stylesheet, "utf8"));
};

const loadInspectedPlugin = async (
    siteDir: string,
    reference: PluginReference,
    manifest: ThemeManifest
): Promise<InspectedPlugin> => {
    try {
        const plugin = await loadPlugin(siteDir, reference, [
            siteDir,
            manifest.themeDir,
        ]);
        return { reference, plugin, error: null };
    } catch (error) {
        if (!(error instanceof NefantarisError)) {
            throw error;
        }
        return { reference, plugin: undefined, error: error.message };
    }
};

const inspectPlugin = (
    { reference, plugin, error }: InspectedPlugin,
    requiredNames: string[],
    settingValues: PluginSettingValues
): PluginInspection => ({
    name: reference.name,
    ...(reference.kind === "named"
        ? { source: null, version: null }
        : sourceConfigEntry(reference)),
    requiredByTheme: requiredNames.includes(reference.name),
    error,
    blocks: Object.keys(plugin?.directives ?? {}),
    settings: plugin?.settings ?? {},
    settingValues: settingValues[reference.name] ?? {},
    head: summarizeHeadTags(
        plugin?.head ?? [],
        settingValues[reference.name] ?? {}
    ),
    functions: (plugin?.functionRoutes ?? []).map((route) => route.route),
});

export const runInspect = async (siteDirArg: string): Promise<void> => {
    const siteDir = resolve(process.cwd(), siteDirArg);
    const { config, manifest } = await loadSiteManifest(siteDir);
    const plugins = pluginNames(config.plugins);
    const inspected: InspectedPlugin[] = [];
    for (const reference of config.plugins) {
        inspected.push(await loadInspectedPlugin(siteDir, reference, manifest));
    }
    const loaded = inspected.flatMap(({ plugin }) =>
        plugin === undefined ? [] : [plugin]
    );
    const blocks = siteBlocks(manifest, loaded);
    const pluginSettings = resolvePluginSettings(config, loaded).values;
    const appearance = resolveAppearance(config, manifest);
    const inspection: SiteInspection = {
        contract: 1,
        site: {
            name: config.name,
            url: config.url,
            image: config.image,
            lang: config.lang,
            nav: config.nav,
            plugins,
        },
        templates: Object.keys(manifest.templates),
        directives: Object.keys(blocks.schemas),
        directiveSchemas: Object.fromEntries(
            Object.entries(blocks.schemas).map(([name, schema]) => [
                name,
                { ...schema, plugin: blockOwner(blocks, name) },
            ])
        ),
        plugins,
        pluginDetails: inspected.map((entry) =>
            inspectPlugin(entry, requiredPluginNames(manifest), pluginSettings)
        ),
        modes: { ...appearance.modes, declared: manifest.modes },
        settings: manifest.settings,
        settingValues: appearance.settings,
        parts: manifest.parts,
        breakpoints: await inspectBreakpoints(siteDir, manifest),
        theme: await inspectTheme(siteDir, config, manifest),
        public: await publicInventory(siteDir, config),
    };
    console.log(JSON.stringify(inspection, null, 4));
};
