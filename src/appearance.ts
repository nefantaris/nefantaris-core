import type { SiteConfig } from "./config.js";
import { resolveModes, type ModeSettings } from "./modes.js";
import type { SettingValues } from "./settings/definitions.js";
import {
    resolveSettings,
    themeSettingOwner,
    type SettingProblem,
} from "./settings/resolve.js";
import type { ThemeManifest } from "./themes/manifest.js";

export type SiteAppearance = {
    modes: ModeSettings;
    settings: SettingValues;
    settingProblems: SettingProblem[];
};

export const resolveAppearance = (
    config: SiteConfig,
    manifest: ThemeManifest
): SiteAppearance => {
    const { values, problems } = resolveSettings(
        manifest.settings,
        config.themeSettings,
        themeSettingOwner(manifest.name)
    );
    return {
        modes: resolveModes(config, manifest),
        settings: values,
        settingProblems: problems,
    };
};
