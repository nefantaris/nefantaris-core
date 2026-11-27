import { expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runNef } from "./commands";
import {
    childThemeFile,
    childThemeSidecar,
    customStylesheet,
    writeCustomizedSite,
} from "./customizedSite";
import { amendJsonFile, makeTempDir, testThemeDir } from "./tempSite";
import { test } from "./test";

const inspect = async (siteDir: string): Promise<unknown> => {
    const result = await runNef(["inspect", siteDir, "--json"]);
    expect(result.exitCode, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
};

const customizedSite = async (label: string): Promise<string> => {
    const siteDir = join(await makeTempDir(label), "site");
    await writeCustomizedSite(siteDir);
    return siteDir;
};

test.describe("nef inspect --json and nef eject for a customized site", () => {
    test("keeps every existing key and adds settings, block schemas, the theme, and public files", async () => {
        const siteDir = await customizedSite("inspect-shape");
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            image: "/favicon.png",
        });

        const inspection = await inspect(siteDir);

        expect(inspection).toMatchObject({
            contract: 1,
            site: { name: "Nefantaris Demo", image: "/favicon.png" },
            templates: ["page", "notFound", "home", "post", "blogIndex"],
            directives: ["gallery", "columns", "column", "badge"],
            plugins: [],
            modes: {
                available: ["light", "dark"],
                default: "system",
                declared: ["light", "dark"],
            },
            directiveSchemas: {
                gallery: {
                    label: "gallery",
                    description: null,
                    body: "markdown",
                    placeholder: null,
                    attributes: {},
                },
                columns: {
                    label: "Columns",
                    description: "Blocks of content side by side.",
                    body: "markdown",
                    attributes: {
                        gap: {
                            type: "select",
                            label: "Gap",
                            description: null,
                            required: false,
                            options: [
                                { value: "narrow", label: "Narrow" },
                                { value: "wide", label: "Wide" },
                            ],
                            default: "narrow",
                        },
                    },
                },
            },
            settings: {
                linkColor: {
                    type: "color",
                    label: "Link colour",
                    description: null,
                    group: "Colours",
                    css: "--color-link",
                    default: { light: "#1d4ed8", dark: "#1d4ed8" },
                },
                logo: {
                    type: "image",
                    label: "Logo",
                    description: null,
                    group: null,
                    default: null,
                },
            },
            settingValues: {
                inkColor: { light: "#222222", dark: "#222222" },
                linkColor: { light: "#0f766e", dark: "#5eead4" },
                font: "serif",
                width: "wide",
                showRouteList: false,
                tagline: "Made by hand",
                logo: "/assets/squares.svg",
            },
            theme: {
                name: "nefantaris-test-theme",
                source: testThemeDir,
                version: "local",
                dir: testThemeDir,
                overrides: [childThemeFile],
            },
            public: {
                files: ["_redirects", "favicon.png", "robots.txt"],
                reserved: [],
                hasRobotsTxt: true,
                hasRedirects: true,
                hasOgImage: true,
                favicon: "favicon.png",
            },
        });
        expect(inspection).toHaveProperty("theme.files", [
            "Layout.tsx",
            "components/PostList.tsx",
            "directives/Badge.tsx",
            "directives/Column.tsx",
            "directives/Columns.tsx",
            "directives/Gallery.tsx",
            "templates/BlogIndexTemplate.tsx",
            "templates/HomeTemplate.tsx",
            "templates/NotFoundTemplate.tsx",
            "templates/PageTemplate.tsx",
            "templates/PostTemplate.tsx",
            "theme.css",
            "theme.json",
        ]);
    });

    test("reports a site without robots, redirects, a favicon, or a shipped share image", async () => {
        const siteDir = await customizedSite("inspect-public");
        const publicDir = join(siteDir, "public");
        for (const file of ["_redirects", "favicon.png", "robots.txt"]) {
            await rm(join(publicDir, file));
        }
        await writeFile(join(publicDir, "index.html"), "<p>Static</p>\n");
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            image: "/assets/missing-share.png",
            modes: { exclude: ["dark"] },
        });

        const inspection = await inspect(siteDir);

        expect(inspection).toMatchObject({
            modes: {
                available: ["light"],
                default: "light",
                declared: ["light", "dark"],
            },
            public: {
                files: ["index.html"],
                reserved: ["index.html"],
                hasRobotsTxt: false,
                hasRedirects: false,
                hasOgImage: false,
                favicon: null,
            },
        });
    });

    test("eject carries the settings, custom.css, and child theme, and leaves child-theme dotfiles behind", async () => {
        const siteDir = await customizedSite("eject-custom");
        const outDir = join(siteDir, "..", "ejected");

        const result = await runNef(["eject", siteDir, "--out", outDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(await readFile(join(outDir, "src", "custom.css"), "utf8")).toBe(
            customStylesheet
        );
        expect(
            await readFile(
                join(outDir, "src", "generated", "settings.css"),
                "utf8"
            )
        ).toBe(
            [
                "@layer nefantaris-settings {",
                "    :root {",
                "        --color-ink: #222222;",
                "        --color-link: #0f766e;",
                '        --font-sans: Georgia, "Times New Roman", serif;',
                "    }",
                "",
                "    @media screen {",
                '        :root:where([data-mode="dark"]) {',
                "            --color-ink: #222222;",
                "            --color-link: #5eead4;",
                "        }",
                "    }",
                "}",
                "",
            ].join("\n")
        );
        expect(
            await readFile(
                join(outDir, "src", "nefantaris", "themeSettings.ts"),
                "utf8"
            )
        ).toContain('font: "system" | "serif";');
        expect(
            await readFile(
                join(outDir, "src", "generated", "content.ts"),
                "utf8"
            )
        ).toContain('"tagline": "Made by hand"');
        expect(await readFile(join(outDir, "src", "app.css"), "utf8")).toMatch(
            /@import "\.\/theme\/theme\.css";\n@import "\.\/generated\/settings\.css";\n@import "\.\/custom\.css";/
        );
        const themeDir = join(outDir, "src", "theme");
        expect(existsSync(join(themeDir, childThemeFile))).toBe(true);
        expect(existsSync(join(themeDir, childThemeSidecar))).toBe(false);
    });
});
