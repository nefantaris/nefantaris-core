import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { listFiles } from "../listFiles.js";
import { copyFileIfChanged, writeFileIfChanged } from "../writeIfChanged.js";
import { childThemeDirFor, collectThemeFiles } from "./files.js";
import {
    notFoundTemplateName,
    themeModuleFileName,
    type ThemeManifest,
} from "./manifest.js";

type InstallThemeOptions = {
    siteDir: string;
    nefantarisDir: string;
    manifest: ThemeManifest;
    pluginBlocks: Record<string, string>;
};

type ThemeImport = { identifier: string; specifier: string };

const contractModuleSpecifier = "../nefantaris/types";

const pascalCase = (name: string): string =>
    name
        .split(/[^A-Za-z0-9]+/)
        .filter((part) => part !== "")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join("");

const templateIdentifier = (name: string): string =>
    `${pascalCase(name)}Template`;

const directiveIdentifier = (name: string): string =>
    `${pascalCase(name)}Directive`;

const moduleSpecifier = (themePath: string): string =>
    `./${themePath.replace(/\.[jt]sx?$/, "")}`;

const propertyKey = (name: string): string =>
    /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);

const recordLines = (
    key: string,
    entries: [string, string][],
    indent: string
): string[] => {
    if (entries.length === 0) {
        return [`${indent}${key}: {},`];
    }
    return [
        `${indent}${key}: {`,
        ...entries.map(
            ([name, identifier]) =>
                `${indent}    ${propertyKey(name)}: ${identifier},`
        ),
        `${indent}},`,
    ];
};

const themeModuleSource = (
    manifest: ThemeManifest,
    pluginBlocks: Record<string, string>
): string => {
    const templates = Object.entries(manifest.templates).filter(
        ([name]) => name !== notFoundTemplateName
    );
    const directives = Object.entries(manifest.directives);
    const blocks = [
        ...directives.map(([name]) => name),
        ...Object.keys(pluginBlocks),
    ];
    const imports: ThemeImport[] = [
        { identifier: "Layout", specifier: moduleSpecifier(manifest.layout) },
        {
            identifier: templateIdentifier(notFoundTemplateName),
            specifier: moduleSpecifier(
                manifest.templates[notFoundTemplateName]
            ),
        },
        ...templates.map(([name, path]) => ({
            identifier: templateIdentifier(name),
            specifier: moduleSpecifier(path),
        })),
        ...directives.map(([name, path]) => ({
            identifier: directiveIdentifier(name),
            specifier: moduleSpecifier(path),
        })),
        ...Object.entries(pluginBlocks).map(([name, specifier]) => ({
            identifier: directiveIdentifier(name),
            specifier,
        })),
    ].sort((first, second) => first.specifier.localeCompare(second.specifier));
    return [
        `import type { Theme } from "${contractModuleSpecifier}";`,
        ...imports.map(
            ({ identifier, specifier }) =>
                `import ${identifier} from "${specifier}";`
        ),
        "",
        "export const theme: Theme = {",
        "    Layout,",
        `    notFound: ${templateIdentifier(notFoundTemplateName)},`,
        ...recordLines(
            "templates",
            templates.map(([name]) => [name, templateIdentifier(name)]),
            "    "
        ),
        ...recordLines(
            "directives",
            blocks.map((name) => [name, directiveIdentifier(name)]),
            "    "
        ),
        "};",
        "",
    ].join("\n");
};

export const installedThemeSources = async (
    themeDir: string,
    childThemeDir: string
): Promise<Map<string, string>> => {
    const sources = new Map<string, string>();
    for (const file of await collectThemeFiles(themeDir)) {
        sources.set(file, join(themeDir, file));
    }
    if (existsSync(childThemeDir)) {
        for (const file of await collectThemeFiles(childThemeDir)) {
            sources.set(file, join(childThemeDir, file));
        }
    }
    sources.delete(themeModuleFileName);
    return sources;
};

export const installTheme = async ({
    siteDir,
    nefantarisDir,
    manifest,
    pluginBlocks,
}: InstallThemeOptions): Promise<void> => {
    const target = join(nefantarisDir, "src", "theme");
    const sources = await installedThemeSources(
        manifest.themeDir,
        childThemeDirFor(siteDir)
    );
    for (const [file, source] of sources) {
        await copyFileIfChanged(source, join(target, file));
    }
    for (const file of await listFiles(target)) {
        if (file !== themeModuleFileName && !sources.has(file)) {
            await rm(join(target, file));
        }
    }
    await writeFileIfChanged(
        join(target, themeModuleFileName),
        themeModuleSource(manifest, pluginBlocks)
    );
};
