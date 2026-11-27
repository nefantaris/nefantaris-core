import { expect } from "@playwright/test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../src/narrow.js";
import type { SettingDefinitions } from "../src/settings/definitions.js";
import { resolveSettings, themeSettingOwner } from "../src/settings/resolve.js";
import { settingsStylesheet } from "../src/settings/stylesheet.js";
import { themeSettingsModuleSource } from "../src/settings/typesModule.js";
import { loadThemeManifest } from "../src/themes/manifest.js";
import { runNef } from "./commands";
import { writeCustomizedSite } from "./customizedSite";
import { customProperty, servedOrigin, serveDist } from "./servedDist";
import {
    amendJsonFile,
    makeTempDir,
    testThemeDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const sampleSettings: SettingDefinitions = {
    accent: {
        type: "color",
        label: "Accent",
        description: null,
        group: "Colours",
        css: "--color-accent",
        default: { light: "#1d4ed8", dark: "#93c5fd" },
        example: null,
    },
    surface: {
        type: "color",
        label: "Surface",
        description: null,
        group: "Colours",
        css: null,
        default: { light: "#ffffff", dark: "#000000" },
        example: null,
    },
    font: {
        type: "select",
        label: "Font",
        description: null,
        group: null,
        css: "--font-sans",
        options: [
            { value: "sans", label: "Sans", css: '"Open Sans", sans-serif' },
            { value: "serif", label: "Serif", css: null },
        ],
        default: "sans",
        example: null,
    },
    radius: {
        type: "select",
        label: "Corners",
        description: null,
        group: null,
        css: null,
        options: [
            { value: "round", label: "Round", css: "1rem" },
            { value: "square", label: "Square", css: "0" },
        ],
        default: "round",
        example: null,
    },
    showDate: {
        type: "boolean",
        label: "Show dates",
        description: null,
        group: null,
        default: true,
        example: null,
    },
    tagline: {
        type: "text",
        label: "Tagline",
        description: null,
        group: null,
        multiline: true,
        default: "",
        example: null,
    },
    logo: {
        type: "image",
        label: "Logo",
        description: null,
        group: null,
        default: null,
        example: null,
    },
};

const writeTheme = async (
    label: string,
    patch: Record<string, unknown>
): Promise<string> => {
    const themeDir = join(await makeTempDir(label), "theme");
    await writeThemeDir(themeDir);
    await amendJsonFile(join(themeDir, "theme.json"), patch);
    return themeDir;
};

const color = { type: "color", label: "Accent", default: "#1d4ed8" };
const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
];

const malformedSettings: { name: string; settings: unknown; error: string }[] =
    [
        {
            name: "an array",
            settings: [],
            error: '"settings" must be an object',
        },
        {
            name: "a capitalised name",
            settings: { Accent: color },
            error: '"settings.Accent" must start with a lowercase letter and use only letters and digits',
        },
        {
            name: "an unknown type",
            settings: { accent: { ...color, type: "colour" } },
            error: '"settings.accent.type" must be one of "color", "select", "boolean", "text", "image"',
        },
        {
            name: "a missing label",
            settings: { accent: { type: "color", default: "#fff" } },
            error: '"settings.accent.label" must be a non-empty string',
        },
        {
            name: "an unknown key",
            settings: { accent: { ...color, lable: "Accent" } },
            error: '"settings.accent.lable" is not a recognised key',
        },
        {
            name: "a colour that is not hex",
            settings: { accent: { ...color, default: "blue" } },
            error: '"settings.accent.default" must be a hex colour such as "#1d4ed8"',
        },
        {
            name: "a colour pair missing its dark value",
            settings: { accent: { ...color, default: { light: "#fff" } } },
            error: '"settings.accent.default.dark" must be a hex colour',
        },
        {
            name: "a css name that is not a custom property",
            settings: { accent: { ...color, css: "color" } },
            error: '"settings.accent.css" must be a CSS custom property name',
        },
        {
            name: "css on a boolean",
            settings: {
                flag: {
                    type: "boolean",
                    label: "Flag",
                    default: true,
                    css: "--flag",
                },
            },
            error: '"settings.flag.css" is only allowed on "color" and "select" settings',
        },
        {
            name: "two settings writing one property",
            settings: {
                first: { ...color, css: "--color-accent" },
                second: { ...color, css: "--color-accent" },
            },
            error: '"settings.second.css" is "--color-accent", which "settings.first.css" already writes',
        },
        {
            name: "a select with no options",
            settings: {
                font: {
                    type: "select",
                    label: "Font",
                    options: [],
                    default: "a",
                },
            },
            error: '"settings.font.options" must be a non-empty array',
        },
        {
            name: "a repeated option value",
            settings: {
                font: {
                    type: "select",
                    label: "Font",
                    options: [options[0], { value: "a", label: "Again" }],
                    default: "a",
                },
            },
            error: '"settings.font.options[1].value" is "a", which "settings.font.options[0]" already uses',
        },
        {
            name: "option css that could escape its rule",
            settings: {
                font: {
                    type: "select",
                    label: "Font",
                    options: [{ value: "a", label: "A", css: "x; color: red" }],
                    default: "a",
                },
            },
            error: '"settings.font.options[0].css" must be a non-empty CSS value without "{", "}", ";", or "<"',
        },
        {
            name: "a select default that is not offered",
            settings: {
                font: { type: "select", label: "Font", options, default: "c" },
            },
            error: '"settings.font.default" must be one of the option values: "a", "b"',
        },
        {
            name: "a boolean default that is a string",
            settings: {
                flag: { type: "boolean", label: "Flag", default: "true" },
            },
            error: '"settings.flag.default" must be true or false',
        },
        {
            name: "a text default that is a number",
            settings: { tagline: { type: "text", label: "Tag", default: 1 } },
            error: '"settings.tagline.default" must be a string',
        },
        {
            name: "a multiline that is not a boolean",
            settings: {
                tagline: {
                    type: "text",
                    label: "Tag",
                    default: "",
                    multiline: "yes",
                },
            },
            error: '"settings.tagline.multiline" must be true or false',
        },
        {
            name: "a colour example that is not hex",
            settings: { accent: { ...color, example: "teal" } },
            error: '"settings.accent.example" must be a hex colour such as "#1d4ed8"',
        },
        {
            name: "a select example that is not offered",
            settings: {
                font: {
                    type: "select",
                    label: "Font",
                    options,
                    default: "a",
                    example: "c",
                },
            },
            error: '"settings.font.example" must be one of the option values: "a", "b"',
        },
        {
            name: "a boolean example that is a string",
            settings: {
                flag: {
                    type: "boolean",
                    label: "Flag",
                    default: true,
                    example: "false",
                },
            },
            error: '"settings.flag.example" must be true or false',
        },
        {
            name: "an image default on plain http",
            settings: {
                logo: {
                    type: "image",
                    label: "Logo",
                    default: "http://example.com/logo.png",
                },
            },
            error: '"settings.logo.default" must be null or a path starting with "/"',
        },
    ];

test.describe("theme settings", () => {
    for (const { name, settings, error } of malformedSettings) {
        test(`theme.json rejects ${name}`, async () => {
            const themeDir = await writeTheme("settings-manifest", {
                settings,
            });

            await expect(loadThemeManifest(themeDir)).rejects.toThrow(
                `${join(themeDir, "theme.json")}: ${error}`
            );
        });
    }

    test("normalizes every setting type with its defaults filled in", async () => {
        const manifest = await loadThemeManifest(testThemeDir);

        expect(manifest.settings.inkColor).toEqual({
            type: "color",
            label: "Text colour",
            description: null,
            group: "Colours",
            css: "--color-ink",
            default: { light: "#171717", dark: "#171717" },
            example: null,
        });
        expect(manifest.settings.tagline).toEqual({
            type: "text",
            label: "Tagline",
            description: "A line under the site name.",
            group: null,
            multiline: false,
            default: "",
            example: null,
        });
        expect(Object.keys(manifest.settings)).toEqual([
            "inkColor",
            "linkColor",
            "font",
            "width",
            "showRouteList",
            "tagline",
            "logo",
        ]);
    });

    test("normalizes an example the way it normalizes the default", async () => {
        const themeDir = await writeTheme("settings-example", {
            settings: {
                accent: { ...color, css: "--accent", example: "#0f766e" },
                font: {
                    type: "select",
                    label: "Font",
                    options,
                    default: "a",
                    example: "b",
                },
                tagline: {
                    type: "text",
                    label: "Tagline",
                    default: "",
                    example: "Notes from the workshop",
                },
            },
        });

        const manifest = await loadThemeManifest(themeDir);

        expect(manifest.settings.accent).toMatchObject({
            default: { light: "#1d4ed8", dark: "#1d4ed8" },
            example: { light: "#0f766e", dark: "#0f766e" },
        });
        expect(manifest.settings.font).toMatchObject({
            default: "a",
            example: "b",
        });
        expect(manifest.settings.tagline).toMatchObject({
            default: "",
            example: "Notes from the workshop",
        });
    });

    test("uses site values that fit and the default for everything else", () => {
        const resolved = resolveSettings(
            sampleSettings,
            {
                accent: { dark: "#ffffff", sepia: "#000000" },
                surface: "#zzzzzz",
                font: "mono",
                radius: "square",
                showDate: "no",
                tagline: 7,
                logo: "/assets/logo.webp",
                mystery: true,
            },
            themeSettingOwner("sample-theme")
        );

        expect(resolved.values).toEqual({
            accent: { light: "#1d4ed8", dark: "#ffffff" },
            surface: { light: "#ffffff", dark: "#000000" },
            font: "sans",
            radius: "square",
            showDate: true,
            tagline: "",
            logo: "/assets/logo.webp",
        });
        expect(
            resolved.problems.map(({ kind, key }) => `${kind} ${key}`)
        ).toEqual([
            "invalid theme.settings.accent.sepia",
            "invalid theme.settings.surface",
            "invalid theme.settings.font",
            "invalid theme.settings.showDate",
            "invalid theme.settings.tagline",
            "unknown theme.settings.mystery",
        ]);
    });

    test("writes colour and select settings as custom properties, with a dark block only for a dark theme", () => {
        const values = resolveSettings(
            sampleSettings,
            { accent: "#0f766e", font: "serif" },
            themeSettingOwner("sample-theme")
        ).values;

        expect(settingsStylesheet(sampleSettings, values, ["light"])).toBe(
            [
                "@layer nefantaris-settings {",
                "    :root {",
                "        --color-accent: #0f766e;",
                "        --font-sans: serif;",
                "    }",
                "}",
                "",
            ].join("\n")
        );
        expect(
            settingsStylesheet(
                sampleSettings,
                resolveSettings(
                    sampleSettings,
                    {},
                    themeSettingOwner("sample-theme")
                ).values,
                ["light", "dark"]
            )
        ).toBe(
            [
                "@layer nefantaris-settings {",
                "    :root {",
                "        --color-accent: #1d4ed8;",
                '        --font-sans: "Open Sans", sans-serif;',
                "    }",
                "",
                "    @media screen {",
                '        :root:where([data-mode="dark"]) {',
                "            --color-accent: #93c5fd;",
                "        }",
                "    }",
                "}",
                "",
            ].join("\n")
        );
        expect(settingsStylesheet({}, {}, ["light", "dark"])).toBe("");
    });

    test("generates a ThemeSettings type precise to the manifest", () => {
        expect(themeSettingsModuleSource(sampleSettings)).toBe(
            [
                "export type ThemeSettings = {",
                "    accent: { light: string; dark: string };",
                "    surface: { light: string; dark: string };",
                '    font: "sans" | "serif";',
                '    radius: "round" | "square";',
                "    showDate: boolean;",
                "    tagline: string;",
                "    logo: string | null;",
                "};",
                "",
            ].join("\n")
        );
        expect(themeSettingsModuleSource({})).toBe(
            "export type ThemeSettings = Record<never, never>;\n"
        );
    });

    test("nef theme check typechecks theme code against the generated settings type", async () => {
        test.setTimeout(300_000);
        const themeDir = join(await makeTempDir("settings-types"), "theme");
        await writeThemeDir(themeDir);
        const probePath = join(themeDir, "components", "SettingsProbe.tsx");
        await writeFile(
            probePath,
            `import type { ThemeSettings } from "nefantaris";

export const isWide = (settings: ThemeSettings): boolean =>
    settings.width === "wide" && settings.showRouteList;
`
        );

        const passing = await runNef(["theme", "check", themeDir]);

        expect(passing.exitCode, passing.stderr).toBe(0);
        expect(passing.stderr).not.toContain("Advice");
        expect(
            await readFile(
                join(themeDir, ".nefantaris", "themeSettings.ts"),
                "utf8"
            )
        ).toContain('width: "narrow" | "wide";');

        await writeFile(
            probePath,
            `import type { ThemeSettings } from "nefantaris";

export const isHuge = (settings: ThemeSettings): boolean =>
    settings.width === "huge" || settings.missing === true;
`
        );

        const failing = await runNef(["theme", "check", themeDir]);

        expect(failing.exitCode).toBe(1);
        const output = `${failing.stdout}${failing.stderr}`;
        expect(output).toContain("components/SettingsProbe.tsx");
        expect(output).toContain('"huge"');
        expect(output).toContain("Property 'missing' does not exist");
    });

    test("a site's settings reach the props and the stylesheet, after the theme's layers and behind custom.css", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("settings-build"), "site");
        await writeCustomizedSite(siteDir);

        const result = await runNef(["build", siteDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        const distDir = join(siteDir, "dist");
        const [stylesheet] = (await readdir(join(distDir, "assets"))).filter(
            (file) => file.endsWith(".css")
        );
        const css = await readFile(join(distDir, "assets", stylesheet), "utf8");
        expect(css).not.toContain("@apply");
        expect(css).toMatch(/\.custom-note\{text-decoration-line:underline\}/);

        await page.emulateMedia({ colorScheme: "light" });
        await serveDist(page, distDir);
        await page.goto(`${servedOrigin}/`);
        await waitForHydration(page);

        expect(await customProperty(page, "--color-link")).toBe("#0f766e");
        expect(await customProperty(page, "--color-ink")).toBe("#334155");
        expect(await customProperty(page, "--font-sans")).toBe(
            'Georgia, "Times New Roman", serif'
        );
        await expect(page.locator("[data-tagline]")).toHaveText("Made by hand");
        await expect(page.locator("[data-width]")).toHaveAttribute(
            "data-width",
            "wide"
        );
        await expect(page.locator("header img")).toHaveAttribute(
            "src",
            "/assets/squares.svg"
        );
        await expect(
            page.getByRole("navigation", { name: "All routes" })
        ).toBeHidden();

        await page.evaluate(() => {
            document.documentElement.dataset.mode = "dark";
        });

        expect(await customProperty(page, "--color-link")).toBe("#5eead4");
        expect(await customProperty(page, "--color-ink")).toBe("#334155");

        await page.emulateMedia({ media: "print" });

        expect(await customProperty(page, "--color-link")).toBe("#0f766e");
        expect(css).toMatch(
            /@layer nefantaris-settings\{:root\{[^}]*--color-link:#0f766e[^}]*\}@media screen\{:root:where\(\[data-mode=dark\]\)\{[^}]*--color-link:#5eead4/
        );
    });

    test("a theme.settings that is not an object fails config load", async () => {
        const siteDir = join(await makeTempDir("settings-shape"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            theme: { source: testThemeDir, version: "local", settings: [] },
        });

        const result = await runNef(["inspect", siteDir, "--json"]);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
            `${join(siteDir, "nefantaris.json")}: "theme.settings" must be an object`
        );
    });

    test("nef doctor reports unknown and invalid setting values as advice without failing", async () => {
        const siteDir = join(await makeTempDir("settings-doctor"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            theme: {
                source: testThemeDir,
                version: "local",
                settings: {
                    inkColor: "black",
                    linkColor: { dark: "#5eead4" },
                    font: "mono",
                    showRouteList: "yes",
                    logo: "/assets/missing-logo.webp",
                    mystery: 1,
                },
            },
        });

        const result = await runNef(["doctor", siteDir, "--json"]);
        const inspect = await runNef(["inspect", siteDir, "--json"]);

        const report: unknown = JSON.parse(result.stdout);
        if (!isRecord(report) || !Array.isArray(report.findings)) {
            throw new Error(`no report: ${result.stderr}`);
        }
        const findings = report.findings.flatMap((finding: unknown) =>
            isRecord(finding) &&
            typeof finding.rule === "string" &&
            /^(settings|images)\//.test(finding.rule)
                ? [
                      `${String(finding.severity)} ${finding.rule} ${String(finding.key)}`,
                  ]
                : []
        );
        expect(findings.sort()).toEqual([
            "advice settings/invalid-value theme.settings.font",
            "advice settings/invalid-value theme.settings.inkColor",
            "advice settings/invalid-value theme.settings.showRouteList",
            "advice settings/unknown theme.settings.mystery",
            "error images/missing-file theme.settings.logo",
        ]);
        expect(inspect.exitCode, inspect.stderr).toBe(0);
        expect(JSON.parse(inspect.stdout)).toMatchObject({
            settingValues: {
                inkColor: { light: "#171717", dark: "#171717" },
                linkColor: { light: "#1d4ed8", dark: "#5eead4" },
                font: "system",
                showRouteList: true,
                logo: "/assets/missing-logo.webp",
            },
        });
    });
});
