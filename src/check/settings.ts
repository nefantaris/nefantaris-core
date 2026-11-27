import {
    resolveSettings,
    themeSettingOwner,
    type SettingProblemKind,
} from "../settings/resolve.js";
import { resolvePluginSettings } from "../plugins/settings.js";
import { configFileName, type CheckContext } from "./context.js";
import { finding, type Finding, type RuleId } from "./rules.js";

const problemRules: Record<SettingProblemKind, RuleId> = {
    unknown: "settings/unknown",
    invalid: "settings/invalid-value",
};

export const settingFindings = ({
    config,
    manifest,
    plugins,
}: CheckContext): Finding[] =>
    [
        ...resolveSettings(
            manifest.settings,
            config.themeSettings,
            themeSettingOwner(manifest.name)
        ).problems,
        ...resolvePluginSettings(config, plugins).problems,
    ].map(({ kind, key, message }) =>
        finding(problemRules[kind], { file: configFileName, key }, message)
    );
