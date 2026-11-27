import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NefantarisError } from "../NefantarisError.js";
import {
    isHeadTagActive,
    pluginMarkerAttribute,
    renderHeadTag,
} from "../plugins/head.js";
import type { PluginManifest } from "../plugins/manifest.js";
import type { PluginSettingValues } from "../plugins/settings.js";
import { writeFileIfChanged } from "../writeIfChanged.js";

const headIndent = "        ";
const headCloseTag = "</head>";

export const pluginHeadLines = (
    plugins: PluginManifest[],
    values: PluginSettingValues
): string[] =>
    plugins.flatMap((plugin) => {
        const settings = values[plugin.name] ?? {};
        return plugin.head
            .filter((tag) => isHeadTagActive(tag, settings))
            .map((tag) => renderHeadTag(tag, plugin.name, settings));
    });

export const writePluginHeadTags = async (
    projectDir: string,
    plugins: PluginManifest[],
    values: PluginSettingValues
): Promise<boolean> => {
    const indexHtmlPath = join(projectDir, "index.html");
    const lines = (await readFile(indexHtmlPath, "utf8"))
        .split("\n")
        .filter((line) => !line.includes(` ${pluginMarkerAttribute}=`));
    const closeIndex = lines.findIndex((line) => line.trim() === headCloseTag);
    if (closeIndex === -1) {
        throw new NefantarisError(
            `${indexHtmlPath} has no ${headCloseTag} line to put plugin head tags before`
        );
    }
    lines.splice(
        closeIndex,
        0,
        ...pluginHeadLines(plugins, values).map((tag) => `${headIndent}${tag}`)
    );
    return writeFileIfChanged(indexHtmlPath, lines.join("\n"));
};
