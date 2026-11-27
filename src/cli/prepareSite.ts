import { resolve } from "node:path";
import { siteBlocks, type SiteBlocks } from "../blocks.js";
import { loadSiteConfig, type SiteConfig } from "../config.js";
import { parseSiteContent, type SiteContent } from "../content/index.js";
import { publishedContent, type ContentOptions } from "../content/types.js";
import type { FunctionRoute } from "../functions/routes.js";
import { pluginFunctionRoutes } from "../functions/site.js";
import { instantiateSite } from "../instantiate/index.js";
import { nefantarisDirFor, templateDir } from "../paths.js";
import {
    installPlugins,
    loadPlugins,
    type LoadedPlugins,
    type ResolvedPlugins,
} from "../plugins/index.js";
import { pluginStoreDir } from "../plugins/store.js";
import { loadThemeManifest, type ThemeManifest } from "../themes/manifest.js";
import { resolveThemeDir } from "../themes/resolve.js";

export type LoadedSiteManifest = {
    config: SiteConfig;
    manifest: ThemeManifest;
};

export type LoadedSitePlugins = LoadedSiteManifest & {
    plugins: LoadedPlugins;
    blocks: SiteBlocks;
    functions: FunctionRoute[];
};

export type ResolvedSite = {
    config: SiteConfig;
    manifest: ThemeManifest;
    plugins: ResolvedPlugins;
    blocks: SiteBlocks;
    functions: FunctionRoute[];
    content: SiteContent;
};

export type PreparedSite = ResolvedSite & {
    siteDir: string;
    nefantarisDir: string;
};

export const editorContent = (isEditor: boolean): ContentOptions => ({
    sourceLines: isEditor,
});

export const loadSiteManifest = async (
    siteDir: string
): Promise<LoadedSiteManifest> => {
    const config = await loadSiteConfig(siteDir);
    const themeDir = await resolveThemeDir(siteDir, config.theme);
    const manifest = await loadThemeManifest(themeDir);
    return { config, manifest };
};

export const loadSitePlugins = async (
    siteDir: string
): Promise<LoadedSitePlugins> => {
    const { config, manifest } = await loadSiteManifest(siteDir);
    const plugins = await loadPlugins({
        siteDir,
        enabled: config.plugins,
        configPath: config.configPath,
        manifest,
        searchDirs: [siteDir, manifest.themeDir],
        isThemeWorkspace: false,
    });
    return {
        config,
        manifest,
        plugins,
        blocks: siteBlocks(manifest, plugins.plugins),
        functions: await pluginFunctionRoutes(siteDir, plugins.plugins),
    };
};

export const resolveSite = async (
    siteDir: string,
    nefantarisDir: string,
    contentOptions: ContentOptions = publishedContent
): Promise<ResolvedSite> => {
    const { config, manifest, plugins, blocks, functions } =
        await loadSitePlugins(siteDir);
    const content = await parseSiteContent(
        siteDir,
        config,
        manifest,
        contentOptions,
        blocks.schemas
    );
    return {
        config,
        manifest,
        plugins: await installPlugins(plugins, pluginStoreDir(nefantarisDir)),
        blocks,
        functions,
        content,
    };
};

export const prepareSite = async (
    siteDirArg: string,
    isEditor = false
): Promise<PreparedSite> => {
    const siteDir = resolve(process.cwd(), siteDirArg);
    const nefantarisDir = nefantarisDirFor(siteDir);
    const site = await resolveSite(
        siteDir,
        nefantarisDir,
        editorContent(isEditor)
    );
    await instantiateSite({
        siteDir,
        nefantarisDir,
        templateDir,
        isEditor,
        ...site,
    });
    return { siteDir, nefantarisDir, ...site };
};
