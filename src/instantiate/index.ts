import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveAppearance, type SiteAppearance } from "../appearance.js";
import {
    pluginBlockModules,
    pluginSettingsByBlock,
    type SiteBlocks,
} from "../blocks.js";
import { siteLang, type SiteConfig } from "../config.js";
import type { SiteContent } from "../content/index.js";
import type { RouteEntry, SiteMeta } from "../content/types.js";
import { systemModeDefault, type ModeSettings } from "../modes.js";
import { devVarsFileName, pluginsProvideFunctions } from "../functions/site.js";
import { isRecord } from "../narrow.js";
import { NefantarisError } from "../NefantarisError.js";
import { pluginTsconfigPaths, type ResolvedPlugins } from "../plugins/index.js";
import type { PluginManifest } from "../plugins/manifest.js";
import { resolvePluginSettings } from "../plugins/settings.js";
import { installPluginSources } from "../plugins/sources.js";
import { runCommand } from "../run.js";
import type { SettingValues } from "../settings/definitions.js";
import { installTheme } from "../themes/index.js";
import type { ThemeManifest } from "../themes/manifest.js";
import { mirrorDirectory, writeFileIfChanged } from "../writeIfChanged.js";
import {
    copySiteStylesheet,
    writeSettingsStylesheet,
    writeThemeSettingsModule,
} from "./customization.js";
import { editorDirName, writeEditorBridge } from "./editorBridge.js";
import { writePluginHeadTags } from "./pluginHead.js";
import { writeRobotsTxt } from "./robotsTxt.js";
import { copySitePublic, writeSiteFavicon } from "./sitePublic.js";

export type InstantiateSiteOptions = {
    siteDir: string;
    nefantarisDir: string;
    templateDir: string;
    config: SiteConfig;
    manifest: ThemeManifest;
    content: SiteContent;
    plugins: ResolvedPlugins;
    blocks: SiteBlocks;
    isEditor: boolean;
    isLive?: boolean;
};

export const skippedTemplateEntries = new Set([
    "node_modules",
    "dist",
    "dist-server",
    editorDirName,
]);

export const copyTemplate = async (
    templateDir: string,
    targetDir: string,
    skipped: Set<string> = skippedTemplateEntries
): Promise<void> => {
    for (const entry of await readdir(templateDir, { withFileTypes: true })) {
        if (skipped.has(entry.name)) {
            continue;
        }
        const target = join(targetDir, entry.name);
        await rm(target, { recursive: true, force: true });
        await cp(join(templateDir, entry.name), target, { recursive: true });
    }
};

const siteMetaFrom = ({ name, url, image }: SiteConfig): SiteMeta => {
    const site: SiteMeta = { name };
    if (url !== undefined) site.url = url;
    if (image !== undefined) site.image = image;
    return site;
};

const contractRoute = ({
    path,
    template,
    meta,
    body,
}: RouteEntry): RouteEntry => ({ path, template, meta, body });

const renderGeneratedContent = (
    config: SiteConfig,
    content: SiteContent,
    { modes, settings }: SiteAppearance,
    pluginSettings: Record<string, SettingValues>
): string =>
    [
        "import type {",
        "    ModeSettings,",
        "    NavItem,",
        "    PluginSettings,",
        "    PostSummary,",
        "    RouteEntry,",
        "    SiteMeta,",
        "    ThemeSettings,",
        '} from "../nefantaris/types";',
        "",
        `export const site: SiteMeta = ${JSON.stringify(siteMetaFrom(config), null, 4)};`,
        "",
        `export const nav: NavItem[] = ${JSON.stringify(config.nav, null, 4)};`,
        "",
        `export const routes: RouteEntry[] = ${JSON.stringify(content.routes.map(contractRoute), null, 4)};`,
        "",
        `export const posts: PostSummary[] = ${JSON.stringify(content.posts, null, 4)};`,
        "",
        `export const modeSettings: ModeSettings = ${JSON.stringify(modes, null, 4)};`,
        "",
        `export const settings: ThemeSettings = ${JSON.stringify(settings, null, 4)};`,
        "",
        `export const pluginSettingsByBlock: Record<string, PluginSettings> = ${JSON.stringify(pluginSettings, null, 4)};`,
        "",
    ].join("\n");

export const writeGeneratedContent = async (
    nefantarisDir: string,
    config: SiteConfig,
    content: SiteContent,
    appearance: SiteAppearance,
    pluginSettings: Record<string, SettingValues>
): Promise<void> => {
    await writeFileIfChanged(
        join(nefantarisDir, "src", "generated", "content.ts"),
        renderGeneratedContent(config, content, appearance, pluginSettings)
    );
};

const htmlOpenTagPattern = /<html\b[^>]*>/;

const htmlOpenTag = (modes: ModeSettings, lang: string): string => {
    const attributes = [
        `lang="${lang}"`,
        `data-modes="${modes.available.join(" ")}"`,
        `data-default-mode="${modes.default}"`,
    ];
    if (modes.default !== systemModeDefault) {
        attributes.push(`data-mode="${modes.default}"`);
    }
    return `<html ${attributes.join(" ")}>`;
};

export const writeHtmlRootAttributes = async (
    nefantarisDir: string,
    config: SiteConfig,
    modes: ModeSettings
): Promise<boolean> => {
    const indexHtmlPath = join(nefantarisDir, "index.html");
    const html = await readFile(indexHtmlPath, "utf8");
    if (!htmlOpenTagPattern.test(html)) {
        throw new NefantarisError(
            `${indexHtmlPath} has no <html> tag to carry the lang and mode attributes`
        );
    }
    return writeFileIfChanged(
        indexHtmlPath,
        html.replace(htmlOpenTagPattern, htmlOpenTag(modes, siteLang(config)))
    );
};

type GeneratedPlugins = Pick<ResolvedPlugins, "aliases" | "roots">;

export const noGeneratedPlugins: GeneratedPlugins = { aliases: {}, roots: [] };

const renderGeneratedPlugins = ({ aliases, roots }: GeneratedPlugins): string =>
    [
        `export const pluginAliases: Record<string, string> = ${JSON.stringify(aliases, null, 4)};`,
        "",
        `export const pluginRoots: string[] = ${JSON.stringify(roots, null, 4)};`,
        "",
    ].join("\n");

export const writeGeneratedPlugins = async (
    nefantarisDir: string,
    plugins: GeneratedPlugins
): Promise<void> => {
    await writeFileIfChanged(
        join(nefantarisDir, "src", "generated", "plugins.ts"),
        renderGeneratedPlugins(plugins)
    );
};

const writeTsconfigPaths = async (
    templateDir: string,
    nefantarisDir: string,
    aliases: Record<string, string>
): Promise<void> => {
    const templateTsconfigPath = join(templateDir, "tsconfig.json");
    const parsed: unknown = JSON.parse(
        await readFile(templateTsconfigPath, "utf8")
    );
    if (!isRecord(parsed) || !isRecord(parsed.compilerOptions)) {
        throw new NefantarisError(
            `${templateTsconfigPath} does not contain "compilerOptions"`
        );
    }
    const { compilerOptions } = parsed;
    const existing = isRecord(compilerOptions.paths)
        ? compilerOptions.paths
        : {};
    const merged = {
        ...parsed,
        compilerOptions: {
            ...compilerOptions,
            paths: { ...existing, ...pluginTsconfigPaths(aliases) },
        },
    };
    await writeFileIfChanged(
        join(nefantarisDir, "tsconfig.json"),
        `${JSON.stringify(merged, null, 4)}\n`
    );
};

export const copyAssets = (
    siteDir: string,
    nefantarisDir: string
): Promise<void> =>
    mirrorDirectory(
        join(siteDir, "assets"),
        join(nefantarisDir, "public", "assets")
    );

const siteGitignoreEntries = [".nefantaris/", "dist/"];

const gitignoreHasEntry = (lines: string[], entry: string): boolean => {
    const bare = entry.replace(/\/$/, "");
    return lines.some((line) => {
        const trimmed = line.trim();
        return trimmed === bare || trimmed === `${bare}/`;
    });
};

export const ensureSiteGitignore = async (
    siteDir: string,
    entries: string[] = siteGitignoreEntries
): Promise<void> => {
    const gitignorePath = join(siteDir, ".gitignore");
    const existing = existsSync(gitignorePath)
        ? await readFile(gitignorePath, "utf8")
        : "";
    const lines = existing.split("\n");
    const missing = entries.filter((entry) => !gitignoreHasEntry(lines, entry));
    if (missing.length === 0) {
        return;
    }
    const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";
    await writeFile(
        gitignorePath,
        `${existing}${separator}${missing.join("\n")}\n`
    );
    console.log(`Added ${missing.join(" and ")} to ${gitignorePath}`);
};

const gitignoreEntriesFor = (plugins: PluginManifest[]): string[] =>
    pluginsProvideFunctions(plugins)
        ? [...siteGitignoreEntries, devVarsFileName]
        : siteGitignoreEntries;

const ensureDependencies = async (
    nefantarisDir: string,
    previousPackageJson: string | undefined
): Promise<void> => {
    const currentPackageJson = await readFile(
        join(nefantarisDir, "package.json"),
        "utf8"
    );
    const hasNodeModules = existsSync(join(nefantarisDir, "node_modules"));
    if (hasNodeModules && currentPackageJson === previousPackageJson) {
        return;
    }
    await runCommand(
        "npm",
        ["install", "--no-audit", "--no-fund"],
        nefantarisDir
    );
};

export type SiteSources = {
    siteDir: string;
    config: SiteConfig;
    manifest: ThemeManifest;
    content: SiteContent;
    plugins: PluginManifest[];
    blocks: SiteBlocks;
};

export const writeSiteSources = async (
    projectDir: string,
    { siteDir, config, manifest, content, plugins, blocks }: SiteSources
): Promise<void> => {
    const appearance = resolveAppearance(config, manifest);
    const pluginSettings = resolvePluginSettings(config, plugins).values;
    await writeHtmlRootAttributes(projectDir, config, appearance.modes);
    await writePluginHeadTags(projectDir, plugins, pluginSettings);
    await installPluginSources(projectDir, plugins);
    await installTheme({
        siteDir,
        nefantarisDir: projectDir,
        manifest,
        pluginBlocks: pluginBlockModules(plugins),
    });
    await writeGeneratedContent(
        projectDir,
        config,
        content,
        appearance,
        pluginSettingsByBlock(blocks, pluginSettings)
    );
    await writeThemeSettingsModule(projectDir, manifest);
    await writeSettingsStylesheet(projectDir, manifest, appearance.settings);
    await copySiteStylesheet(siteDir, projectDir);
    await writeRobotsTxt(projectDir, config.url);
    await copySitePublic(siteDir, projectDir);
    await writeSiteFavicon(siteDir, projectDir);
    await copyAssets(siteDir, projectDir);
};

export const refreshSite = async ({
    siteDir,
    nefantarisDir,
    templateDir,
    config,
    manifest,
    content,
    plugins,
    blocks,
    isEditor,
    isLive = false,
}: InstantiateSiteOptions): Promise<void> => {
    await writeSiteSources(nefantarisDir, {
        siteDir,
        config,
        manifest,
        content,
        plugins: plugins.plugins,
        blocks,
    });
    await writeEditorBridge({
        templateDir,
        nefantarisDir,
        siteDir,
        themeDir: manifest.themeDir,
        content,
        isEditor,
    });
    await ensureSiteGitignore(siteDir, gitignoreEntriesFor(plugins.plugins));
    if (isLive) {
        return;
    }
    await writeTsconfigPaths(templateDir, nefantarisDir, plugins.aliases);
    await writeGeneratedPlugins(nefantarisDir, plugins);
};

export const instantiateSite = async (
    options: InstantiateSiteOptions
): Promise<void> => {
    const { nefantarisDir, templateDir } = options;
    const packageJsonPath = join(nefantarisDir, "package.json");
    const previousPackageJson = existsSync(packageJsonPath)
        ? await readFile(packageJsonPath, "utf8")
        : undefined;
    await mkdir(nefantarisDir, { recursive: true });
    await copyTemplate(templateDir, nefantarisDir);
    await refreshSite(options);
    await ensureDependencies(nefantarisDir, previousPackageJson);
};
