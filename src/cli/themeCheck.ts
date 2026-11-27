import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { settingDefaultDrift } from "../settings/drift.js";
import { unlayeredSettingProperties } from "../settings/unlayered.js";
import {
    themeManifestFileName,
    themeStylesheetFileName,
    type ThemeManifest,
} from "../themes/manifest.js";
import { runTool } from "../tools.js";
import { collectThemeFiles, withExtensions } from "../themes/files.js";
import {
    assertNoUndeclaredImports,
    findUndeclaredImports,
} from "../themes/imports.js";
import { partAdvice, type PartAdvice } from "../themes/parts.js";
import {
    missingSemanticColors,
    semanticColorToken,
} from "../themes/semanticColors.js";
import { prepareThemeWorkspace } from "../themes/workspace.js";

const prettierConfigFileName = "prettier.config.json";

const prettierConfig = `${JSON.stringify(
    {
        tabWidth: 4,
        trailingComma: "es5",
        plugins: [
            "prettier-plugin-organize-imports",
            "prettier-plugin-tailwindcss",
        ],
    },
    null,
    4
)}\n`;

type ThemeCheckAdvice = {
    rule: string;
    location: string;
    message: string;
};

const partAdviceLines = (advice: PartAdvice[]): ThemeCheckAdvice[] =>
    advice.map(({ rule, file, message }) => ({
        rule,
        location: file,
        message,
    }));

const stylesheetLocation = (line?: number): string =>
    line === undefined
        ? themeStylesheetFileName
        : `${themeStylesheetFileName}:${String(line)}`;

const unlayeredSettingAdvice = (
    css: string,
    manifest: ThemeManifest
): ThemeCheckAdvice[] =>
    unlayeredSettingProperties(css, manifest.settings).map(
        ({ setting, property, line }) => ({
            rule: "settings/unlayered-property",
            location: stylesheetLocation(line),
            message: `${property} is set outside any cascade layer, so it beats the site's "${setting}" setting; move it into @theme or @layer base, or under @media print`,
        })
    );

const defaultDriftAdvice = (
    css: string,
    manifest: ThemeManifest
): ThemeCheckAdvice[] =>
    settingDefaultDrift(css, manifest.settings, manifest.modes).map(
        ({ setting, property, mode, declared, expected, line }) => ({
            rule: "settings/default-drift",
            location: stylesheetLocation(line),
            message: `${property} is ${declared} here, but "settings.${setting}" in ${themeManifestFileName} defaults to ${expected} for ${mode} mode; core writes the setting's value over this one, so keep the two in step`,
        })
    );

const semanticColorAdvice = (css: string): ThemeCheckAdvice[] => {
    const missing = missingSemanticColors(css);
    return missing.length === 0
        ? []
        : [
              {
                  rule: "colors/missing-semantic",
                  location: stylesheetLocation(),
                  message: `the semantic colours ${missing.join(", ")} are missing; plugins with UI style themselves with them, so declare ${missing.map(semanticColorToken).join(", ")} in @theme or @theme inline`,
              },
          ];
};

const stylesheetAdvice = async (
    themeDir: string,
    manifest: ThemeManifest
): Promise<ThemeCheckAdvice[]> => {
    const css = await readFile(join(themeDir, themeStylesheetFileName), "utf8");
    return [
        ...semanticColorAdvice(css),
        ...unlayeredSettingAdvice(css, manifest),
        ...defaultDriftAdvice(css, manifest),
    ];
};

const printAdvice = (advice: ThemeCheckAdvice[]): void => {
    if (advice.length === 0) {
        return;
    }
    console.warn(
        [
            "Advice (the check is unaffected):",
            ...advice.map(
                ({ rule, location, message }) =>
                    `  ${location}: ${message} [${rule}]`
            ),
        ].join("\n")
    );
};

export const runThemeCheck = async (themeDirArg: string): Promise<void> => {
    const { themeDir, workDir, manifest, plugins } =
        await prepareThemeWorkspace(themeDirArg);
    const files = await collectThemeFiles(themeDir);
    const sourceFiles = withExtensions(files, [".ts", ".tsx"]);
    const pluginPackages = plugins.plugins.flatMap((plugin) =>
        Object.keys(plugin.dependencies)
    );

    assertNoUndeclaredImports(
        manifest,
        await findUndeclaredImports(themeDir, sourceFiles, pluginPackages)
    );
    printAdvice([
        ...(await stylesheetAdvice(themeDir, manifest)),
        ...partAdviceLines(
            await partAdvice(themeDir, sourceFiles, manifest.parts)
        ),
    ]);

    await runTool(
        workDir,
        "tsc",
        ["--noEmit", "--project", join(themeDir, "tsconfig.json")],
        themeDir
    );
    await runTool(
        workDir,
        "tsc",
        ["--noEmit", "--project", join(workDir, "tsconfig.json")],
        workDir
    );
    await runTool(
        workDir,
        "oxlint",
        ["--config", join(workDir, ".oxlintrc.json"), ...sourceFiles],
        themeDir
    );

    const prettierConfigPath = join(workDir, prettierConfigFileName);
    await writeFile(prettierConfigPath, prettierConfig);
    await runTool(
        workDir,
        "prettier",
        [
            "--check",
            "--config",
            prettierConfigPath,
            ...withExtensions(files, [".ts", ".tsx", ".css", ".json", ".md"]),
        ],
        themeDir
    );

    console.log(`Theme "${manifest.name}" passes nef theme check`);
};
