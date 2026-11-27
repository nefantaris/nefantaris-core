import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SiteBlocks } from "../blocks.js";
import type { SiteConfig } from "../config.js";
import type { SiteContent } from "../content/index.js";
import { pluginFunctionsDirName } from "../functions/site.js";
import { isRecord } from "../narrow.js";
import { NefantarisError } from "../NefantarisError.js";
import type { LoadedPlugins } from "../plugins/index.js";
import type { ThemeManifest } from "../themes/manifest.js";
import { editorDirName } from "./editorBridge.js";
import {
    copyTemplate,
    noGeneratedPlugins,
    skippedTemplateEntries,
    writeGeneratedPlugins,
    writeSiteSources,
} from "./index.js";

type EjectSiteOptions = {
    siteDir: string;
    outDir: string;
    templateDir: string;
    packageName: string;
    config: SiteConfig;
    manifest: ThemeManifest;
    content: SiteContent;
    plugins: LoadedPlugins;
    blocks: SiteBlocks;
};

const ejectSkippedEntries = new Set([
    ...skippedTemplateEntries,
    pluginFunctionsDirName,
    "package-lock.json",
    "README.md",
]);

const tsconfigFileName = "tsconfig.json";

const ejectedTsconfig = (templateTsconfig: string): string =>
    templateTsconfig.replace(
        `"include": ["src", "${editorDirName}"]`,
        '"include": ["src"]'
    );

const sortedRecord = (
    record: Record<string, unknown>
): Record<string, unknown> =>
    Object.fromEntries(
        Object.entries(record).sort(([first], [second]) =>
            first.localeCompare(second)
        )
    );

const ejectedPackageJson = (
    templatePackageJson: string,
    templatePackageJsonPath: string,
    packageName: string,
    pluginDependencies: Record<string, string>
): string => {
    const parsed: unknown = JSON.parse(templatePackageJson);
    if (!isRecord(parsed) || !isRecord(parsed.dependencies)) {
        throw new NefantarisError(
            `${templatePackageJsonPath} does not contain "dependencies"`
        );
    }
    const ejected = {
        ...parsed,
        name: packageName,
        dependencies: sortedRecord({
            ...parsed.dependencies,
            ...pluginDependencies,
        }),
    };
    return `${JSON.stringify(ejected, null, 4)}\n`;
};

const ejectedReadme = (siteName: string): string => `# ${siteName}

A standalone React site ejected from Nefantaris. Nothing here depends on
Nefantaris any more: the theme, the parsed content, and every plugin
dependency are ordinary files and \`package.json\` dependencies.

Built with React, TypeScript, Vite, Wouter, and Tailwind CSS.

- \`src/theme/\` — the theme components and \`theme.css\`
- \`src/generated/content.ts\` — the routes, posts, nav, and theme settings
  parsed from the content repo
- \`src/generated/settings.css\` — the theme settings written as CSS custom
  properties
- \`src/custom.css\` — the site's own CSS, loaded after the theme's
- \`src/plugins/\` — the source of each plugin that provides blocks, when
  the site enables one
- \`functions/\` — Cloudflare Pages Functions bundled from the site's
  plugins, when one provides them; Pages deploys them with the site
- \`src/nefantaris/\` — contract types, the markdown-tree renderer, head
  handling
- \`scripts/build.mjs\` — the Vite client and SSR builds, then one
  prerendered HTML file per route and, when the site has a url,
  \`sitemap.xml\`

## Commands

| Command                | Description                                   |
| ---------------------- | --------------------------------------------- |
| \`npm run dev\`          | Start the Vite dev server                     |
| \`npm run build\`        | Type-check, build, and prerender to \`dist/\`  |
| \`npm run preview\`      | Preview the production build                  |
| \`npm run lint\`         | Lint and auto-fix with oxlint                 |
| \`npm run lint:check\`   | Lint without fixing                           |
| \`npm run format\`       | Format with Prettier                          |
| \`npm run format:check\` | Check formatting without writing              |
`;

export const ejectSite = async ({
    siteDir,
    outDir,
    templateDir,
    packageName,
    config,
    manifest,
    content,
    plugins,
    blocks,
}: EjectSiteOptions): Promise<void> => {
    await mkdir(outDir, { recursive: true });
    await copyTemplate(templateDir, outDir, ejectSkippedEntries);
    await writeSiteSources(outDir, {
        siteDir,
        config,
        manifest,
        content,
        plugins: plugins.plugins,
        blocks,
    });
    await writeGeneratedPlugins(outDir, noGeneratedPlugins);
    await writeFile(
        join(outDir, tsconfigFileName),
        ejectedTsconfig(
            await readFile(join(templateDir, tsconfigFileName), "utf8")
        )
    );
    const templatePackageJsonPath = join(templateDir, "package.json");
    await writeFile(
        join(outDir, "package.json"),
        ejectedPackageJson(
            await readFile(templatePackageJsonPath, "utf8"),
            templatePackageJsonPath,
            packageName,
            plugins.dependencies
        )
    );
    await writeFile(join(outDir, "README.md"), ejectedReadme(config.name));
};
