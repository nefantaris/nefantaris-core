import { readFile, rm, writeFile } from "node:fs/promises";
import { loadSiteConfig } from "../config.js";
import { removeFromTopLevelArray } from "../jsonEdit.js";
import { NefantarisError } from "../NefantarisError.js";
import { loadThemeManifest, requiredPluginNames } from "../themes/manifest.js";
import { resolveThemeDir } from "../themes/resolve.js";
import type { PluginReference } from "./reference.js";
import { pluginSnapshotDir } from "./resolve.js";

const pluginsKey = "plugins";

const removeSnapshot = async (
    siteDir: string,
    reference: PluginReference
): Promise<void> => {
    if (reference.kind !== "git") {
        return;
    }
    await rm(pluginSnapshotDir(siteDir, reference.name, reference), {
        recursive: true,
        force: true,
    });
};

export const disablePlugin = async (
    siteDir: string,
    name: string
): Promise<void> => {
    const config = await loadSiteConfig(siteDir);
    const { configPath } = config;
    const index = config.plugins.findIndex(
        (reference) => reference.name === name
    );
    const reference = config.plugins[index];
    if (reference === undefined) {
        console.log(`${configPath} does not enable "${name}"`);
        return;
    }
    const manifest = await loadThemeManifest(
        await resolveThemeDir(siteDir, config.theme)
    );
    if (requiredPluginNames(manifest).includes(name)) {
        throw new NefantarisError(
            `${configPath}: theme "${manifest.name}" requires the plugin "${name}", so it stays enabled while the site uses this theme`
        );
    }
    await removeSnapshot(siteDir, reference);
    await writeFile(
        configPath,
        removeFromTopLevelArray(
            await readFile(configPath, "utf8"),
            pluginsKey,
            index
        )
    );
    console.log(`Removed "${name}" from ${configPath}`);
};
