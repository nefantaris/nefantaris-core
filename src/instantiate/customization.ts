import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SettingValues } from "../settings/definitions.js";
import { settingsStylesheet } from "../settings/stylesheet.js";
import {
    themeSettingsModuleName,
    themeSettingsModuleSource,
} from "../settings/typesModule.js";
import type { ThemeManifest } from "../themes/manifest.js";
import { writeFileIfChanged } from "../writeIfChanged.js";

export const siteStylesheetFileName = "custom.css";

const settingsStylesheetPath = (nefantarisDir: string): string =>
    join(nefantarisDir, "src", "generated", "settings.css");

const themeSettingsModulePath = (nefantarisDir: string): string =>
    join(nefantarisDir, "src", "nefantaris", `${themeSettingsModuleName}.ts`);

export const writeSettingsStylesheet = (
    nefantarisDir: string,
    manifest: ThemeManifest,
    values: SettingValues
): Promise<boolean> =>
    writeFileIfChanged(
        settingsStylesheetPath(nefantarisDir),
        settingsStylesheet(manifest.settings, values, manifest.modes)
    );

export const writeThemeSettingsModule = (
    nefantarisDir: string,
    manifest: ThemeManifest
): Promise<boolean> =>
    writeFileIfChanged(
        themeSettingsModulePath(nefantarisDir),
        themeSettingsModuleSource(manifest.settings)
    );

export const copySiteStylesheet = async (
    siteDir: string,
    nefantarisDir: string
): Promise<boolean> => {
    const sourcePath = join(siteDir, siteStylesheetFileName);
    const contents = existsSync(sourcePath)
        ? await readFile(sourcePath, "utf8")
        : "";
    return writeFileIfChanged(
        join(nefantarisDir, "src", siteStylesheetFileName),
        contents
    );
};
