import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pluginSourcesDirName } from "../blocks.js";
import { isSkippedThemeEntry } from "../themes/files.js";
import { mirrorDirectory } from "../writeIfChanged.js";
import type { PluginManifest } from "./manifest.js";

const skippedRootDirs = ["functions", "test", "dist"];

const isSkippedPluginFile = (name: string): boolean =>
    (name.startsWith("package") || name.startsWith("tsconfig")) &&
    name.endsWith(".json");

const skippedDirsFor = (plugin: PluginManifest): Set<string> =>
    new Set([
        ...skippedRootDirs,
        ...(plugin.functions === undefined ? [] : [plugin.functions]),
    ]);

const collectFrom = async (
    rootDir: string,
    relativeDir: string,
    skippedDirs: Set<string>
): Promise<string[]> => {
    const entries = await readdir(join(rootDir, relativeDir), {
        withFileTypes: true,
    });
    const files: string[] = [];
    for (const entry of entries) {
        if (isSkippedThemeEntry(entry.name)) {
            continue;
        }
        const path =
            relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
        if (entry.isDirectory()) {
            if (!skippedDirs.has(path)) {
                files.push(...(await collectFrom(rootDir, path, skippedDirs)));
            }
            continue;
        }
        if (entry.isFile() && !isSkippedPluginFile(entry.name)) {
            files.push(path);
        }
    }
    return files;
};

export const collectPluginFiles = async (
    plugin: PluginManifest
): Promise<string[]> =>
    (await collectFrom(plugin.pluginDir, "", skippedDirsFor(plugin))).sort();

const hasBlocks = (plugin: PluginManifest): boolean =>
    Object.keys(plugin.directives).length > 0;

export const installPluginSources = async (
    projectDir: string,
    plugins: PluginManifest[]
): Promise<void> => {
    const targetRoot = join(projectDir, "src", pluginSourcesDirName);
    const installed = plugins.filter(hasBlocks);
    for (const plugin of installed) {
        await mirrorDirectory(
            plugin.pluginDir,
            join(targetRoot, plugin.name),
            await collectPluginFiles(plugin)
        );
    }
    if (!existsSync(targetRoot)) {
        return;
    }
    const kept = new Set(installed.map((plugin) => plugin.name));
    for (const entry of await readdir(targetRoot)) {
        if (!kept.has(entry)) {
            await rm(join(targetRoot, entry), { recursive: true, force: true });
        }
    }
};
