import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { resolveAppearance } from "../appearance.js";
import { pluginBlockModules, pluginSettingsByBlock } from "../blocks.js";
import { loadSiteConfig, type SiteConfig } from "../config.js";
import { parseSiteContent } from "../content/index.js";
import { devVarsFileName } from "../functions/site.js";
import {
    copySiteStylesheet,
    siteStylesheetFileName,
    writeSettingsStylesheet,
} from "../instantiate/customization.js";
import {
    devConfigFileName,
    waitForDevPreview,
    writeDevConfig,
    writeDevPreview,
    type DevLive,
} from "../instantiate/devPreview.js";
import {
    copyAssets,
    noGeneratedPlugins,
    refreshSite,
    writeGeneratedContent,
    writeGeneratedPlugins,
    writeHtmlRootAttributes,
} from "../instantiate/index.js";
import {
    writeEditorFiles,
    writeEditorSources,
} from "../instantiate/editorBridge.js";
import { writePluginHeadTags } from "../instantiate/pluginHead.js";
import { robotsTxtFileName, writeRobotsTxt } from "../instantiate/robotsTxt.js";
import {
    copySitePublic,
    restoreTemplatePublicFile,
    sitePublicDir,
    sitePublishedFiles,
    writeSiteFavicon,
} from "../instantiate/sitePublic.js";
import { NefantarisError } from "../NefantarisError.js";
import { templateDir } from "../paths.js";
import { pluginManifestFileName } from "../plugins/manifest.js";
import { resolvePluginSettings } from "../plugins/settings.js";
import { installPluginSources } from "../plugins/sources.js";
import type { SettingProblem } from "../settings/resolve.js";
import { childThemeDirFor, childThemeDirName } from "../themes/files.js";
import { installTheme } from "../themes/index.js";
import { themeManifestFileName } from "../themes/manifest.js";
import { watchThemeTree, type ThemeTreeWatch } from "../themes/watch.js";
import { runTool } from "../tools.js";
import {
    editorContent,
    prepareSite,
    resolveSite,
    type ResolvedSite,
} from "./prepareSite.js";

type Task = () => Promise<unknown>;

const configFileName = "nefantaris.json";
const assetsDirName = "assets";
const publicDirName = "public";
const settleDelay = 100;
const reloadTimeout = 15_000;
const reloadRetries = 2;

const reportErrors = async (task: Task): Promise<void> => {
    try {
        await task();
    } catch (error) {
        if (error instanceof NefantarisError) {
            console.error(error.message);
            return;
        }
        throw error;
    }
};

const watchDirectory = (dir: string, onChange: () => void): ThemeTreeWatch => {
    let watcher: FSWatcher | undefined;
    const close = (): void => {
        watcher?.close();
        watcher = undefined;
    };
    const restart = (): void => {
        close();
        if (existsSync(dir)) {
            watcher = watch(dir, { recursive: true }, onChange);
            watcher.on("error", close);
        }
    };
    restart();
    return { restart, close };
};

const isSame = (first: unknown, second: unknown): boolean =>
    JSON.stringify(first) === JSON.stringify(second);

const needsReinstantiation = (
    previous: SiteConfig,
    next: SiteConfig
): boolean =>
    !isSame(previous.theme, next.theme) ||
    !isSame(previous.plugins, next.plugins);

const devLiveFor = (siteDir: string, site: ResolvedSite): DevLive => ({
    aliases: site.plugins.aliases,
    functions: site.functions,
    devVars: join(siteDir, devVarsFileName),
});

const reportFunctions = (siteDir: string, site: ResolvedSite): void => {
    if (site.functions.length === 0) {
        return;
    }
    console.log(
        `Serving plugin functions at ${site.functions.map((route) => route.route).join(", ")} with variables from ${join(siteDir, devVarsFileName)}`
    );
};

const localPluginDirs = (site: ResolvedSite): string[] =>
    site.plugins.plugins
        .filter(
            (plugin) =>
                site.config.plugins.find(
                    (reference) => reference.name === plugin.name
                )?.kind !== "git"
        )
        .map((plugin) => plugin.pluginDir);

export const runDev = async (
    siteDirArg: string,
    viteArgs: string[],
    isEditor: boolean
): Promise<void> => {
    const prepared = await prepareSite(siteDirArg, isEditor);
    const contentOptions = editorContent(isEditor);
    const { siteDir, nefantarisDir } = prepared;
    await writeGeneratedPlugins(nefantarisDir, noGeneratedPlugins);
    await writeDevPreview(nefantarisDir, devLiveFor(siteDir, prepared));
    await writeDevConfig(nefantarisDir);
    reportFunctions(siteDir, prepared);
    let site: ResolvedSite = prepared;
    let publishedFiles = await sitePublishedFiles(siteDir);
    let queue: Promise<void> = Promise.resolve();
    let queuedTasks = 0;
    let owedReload: DevLive | undefined;

    const reloadPreview = async (
        live: DevLive,
        retriesLeft: number
    ): Promise<void> => {
        const instance = await writeDevPreview(nefantarisDir, live);
        if (await waitForDevPreview(nefantarisDir, instance, reloadTimeout)) {
            return;
        }
        if (retriesLeft === 0) {
            console.warn(
                "The preview did not pick up the re-instantiated site; reload it by hand."
            );
            return;
        }
        await reloadPreview(live, retriesLeft - 1);
    };

    const runQueued = async (task: Task): Promise<void> => {
        queuedTasks -= 1;
        await reportErrors(task);
        if (queuedTasks > 0 || owedReload === undefined) {
            return;
        }
        const live = owedReload;
        owedReload = undefined;
        await reloadPreview(live, reloadRetries);
    };

    const debounced = (task: Task): (() => void) => {
        let timer: NodeJS.Timeout | undefined;
        return () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                queuedTasks += 1;
                queue = queue.then(() => runQueued(task));
            }, settleDelay);
        };
    };

    const regenerate = async (
        siteConfig: SiteConfig
    ): Promise<SettingProblem[]> => {
        const { manifest, blocks } = site;
        const plugins = site.plugins.plugins;
        const appearance = resolveAppearance(siteConfig, manifest);
        const pluginSettings = resolvePluginSettings(siteConfig, plugins);
        const content = await parseSiteContent(
            siteDir,
            siteConfig,
            manifest,
            contentOptions,
            blocks.schemas
        );
        await writeSettingsStylesheet(
            nefantarisDir,
            manifest,
            appearance.settings
        );
        await writeHtmlRootAttributes(
            nefantarisDir,
            siteConfig,
            appearance.modes
        );
        await writePluginHeadTags(
            nefantarisDir,
            plugins,
            pluginSettings.values
        );
        await writeGeneratedContent(
            nefantarisDir,
            siteConfig,
            content,
            appearance,
            pluginSettingsByBlock(blocks, pluginSettings.values)
        );
        if (isEditor) {
            await writeEditorSources(nefantarisDir, siteDir, content);
        }
        return [...appearance.settingProblems, ...pluginSettings.problems];
    };

    const syncPublic = async (siteConfig: SiteConfig): Promise<void> => {
        const current = await sitePublishedFiles(siteDir);
        for (const removed of publishedFiles.filter(
            (path) => !current.includes(path)
        )) {
            await restoreTemplatePublicFile(
                templateDir,
                nefantarisDir,
                removed
            );
        }
        publishedFiles = current;
        if (!current.includes(robotsTxtFileName)) {
            await writeRobotsTxt(nefantarisDir, siteConfig.url);
        }
        await copySitePublic(siteDir, nefantarisDir);
        await writeSiteFavicon(siteDir, nefantarisDir);
    };

    const syncEditorFiles = async (): Promise<void> => {
        if (isEditor) {
            await writeEditorFiles(
                nefantarisDir,
                siteDir,
                site.manifest.themeDir
            );
        }
    };

    const syncTheme = async (): Promise<void> => {
        await syncEditorFiles();
        await installTheme({
            siteDir,
            nefantarisDir,
            manifest: site.manifest,
            pluginBlocks: pluginBlockModules(site.plugins.plugins),
        });
    };

    const syncStylesheet = async (): Promise<void> => {
        await syncEditorFiles();
        await copySiteStylesheet(siteDir, nefantarisDir);
    };

    const syncPluginSources = (): Promise<void> =>
        installPluginSources(nefantarisDir, site.plugins.plugins);

    let localThemeWatch: ThemeTreeWatch | undefined;
    let localPluginWatches: ThemeTreeWatch[] = [];

    const reinstantiate = async (): Promise<void> => {
        try {
            const resolved = await resolveSite(
                siteDir,
                nefantarisDir,
                contentOptions
            );
            await syncPublic(resolved.config);
            await refreshSite({
                siteDir,
                nefantarisDir,
                templateDir,
                isEditor,
                isLive: true,
                ...resolved,
            });
            site = resolved;
            owedReload = devLiveFor(siteDir, resolved);
            reportFunctions(siteDir, resolved);
            watchLocalTheme();
            watchLocalPlugins();
            console.log(
                `Re-instantiated the preview with theme "${resolved.manifest.name}"`
            );
        } catch (error) {
            if (!(error instanceof NefantarisError)) {
                throw error;
            }
            console.error(
                `${error.message}\nnef dev is still serving the last good build.`
            );
        }
    };

    const reloadConfig = async (): Promise<void> => {
        const updated = await loadSiteConfig(siteDir);
        if (needsReinstantiation(site.config, updated)) {
            await reinstantiate();
            return;
        }
        const settingProblems = await regenerate(updated);
        await syncPublic(updated);
        site = { ...site, config: updated };
        for (const problem of settingProblems) {
            console.warn(
                `${updated.configPath} (${problem.key}): ${problem.message}`
            );
        }
    };

    const onContentChanged = debounced(() => regenerate(site.config));
    const onConfigChanged = debounced(reloadConfig);
    const onStylesheetChanged = debounced(syncStylesheet);
    const onAssetsChanged = debounced(() => copyAssets(siteDir, nefantarisDir));
    const onPublicChanged = debounced(() => syncPublic(site.config));
    const onThemeFilesChanged = debounced(syncTheme);
    const onThemeManifestChanged = debounced(reinstantiate);
    const onPluginFilesChanged = debounced(syncPluginSources);

    const watchLocalTheme = (): void => {
        localThemeWatch?.close();
        localThemeWatch =
            site.config.theme.kind === "local"
                ? watchThemeTree(site.manifest.themeDir, (entry) => {
                      if (entry === null || entry === themeManifestFileName) {
                          onThemeManifestChanged();
                          return;
                      }
                      onThemeFilesChanged();
                  })
                : undefined;
    };

    const watchLocalPlugins = (): void => {
        for (const watcher of localPluginWatches) {
            watcher.close();
        }
        localPluginWatches = localPluginDirs(site).map((pluginDir) =>
            watchThemeTree(pluginDir, (entry) => {
                if (entry === null || entry === pluginManifestFileName) {
                    onThemeManifestChanged();
                    return;
                }
                onPluginFilesChanged();
            })
        );
    };

    watchLocalTheme();
    watchLocalPlugins();
    const childThemeWatch = watchThemeTree(
        childThemeDirFor(siteDir),
        onThemeFilesChanged
    );
    const assetsWatch = watchDirectory(
        join(siteDir, assetsDirName),
        onAssetsChanged
    );
    const publicWatch = watchDirectory(sitePublicDir(siteDir), onPublicChanged);
    const contentWatcher = watch(
        join(siteDir, "content"),
        { recursive: true },
        onContentChanged
    );
    const siteWatcher = watch(siteDir, (_event, fileName) => {
        const isUnknown = fileName === null;
        if (isUnknown || fileName === configFileName) {
            onConfigChanged();
        }
        if (isUnknown || fileName === siteStylesheetFileName) {
            onStylesheetChanged();
        }
        if (isUnknown || fileName === assetsDirName) {
            assetsWatch.restart();
            onAssetsChanged();
        }
        if (isUnknown || fileName === publicDirName) {
            publicWatch.restart();
            onPublicChanged();
        }
        if (isUnknown || fileName === childThemeDirName) {
            childThemeWatch.restart();
            onThemeFilesChanged();
        }
    });

    try {
        await runTool(
            nefantarisDir,
            "vite",
            ["--config", devConfigFileName, ...viteArgs],
            nefantarisDir
        );
    } finally {
        contentWatcher.close();
        siteWatcher.close();
        assetsWatch.close();
        publicWatch.close();
        childThemeWatch.close();
        localThemeWatch?.close();
        for (const watcher of localPluginWatches) {
            watcher.close();
        }
    }
};
