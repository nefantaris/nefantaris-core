import { expect, type Page } from "@playwright/test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isRecord } from "../src/narrow.js";
import { customSettings, writeCustomizedSite } from "./customizedSite";
import { devUrlIn, startDev } from "./devServer";
import { customProperty } from "./servedDist";
import {
    amendJsonFile,
    makeTempDir,
    testPluginName,
    testThemeDir,
    writeTempSite,
    writeTestPlugin,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const reloadMarker = "nefantarisDevMarker";

const childTemplate = (
    marker: string
): string => `import type { TemplateProps } from "nefantaris";

const PageTemplate = ({ meta, children }: TemplateProps) => (
    <article data-child-template="${marker}">
        <h1>{meta.title}</h1>
        {children}
    </article>
);

export default PageTemplate;
`;

const amendedManifest = async (manifestPath: string): Promise<string> => {
    const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!isRecord(manifest) || !isRecord(manifest.settings)) {
        throw new Error(`${manifestPath} has no settings`);
    }
    return `${JSON.stringify(
        {
            ...manifest,
            settings: {
                ...manifest.settings,
                accentColor: {
                    type: "color",
                    label: "Accent",
                    css: "--color-accent",
                    default: "#123456",
                },
            },
        },
        null,
        4
    )}\n`;
};

const datedModule = `import { format } from "date-fns";

export const yearOf = (date: Date): string => format(date, "yyyy");
`;

const liveSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>\n';

const contentTypeOf = async (url: string): Promise<string> =>
    (await fetch(url)).headers.get("content-type") ?? "";

const textOf = async (url: string): Promise<string> =>
    (await fetch(url)).text();

const isServing = async (url: string): Promise<boolean> => {
    try {
        return (await fetch(url)).ok;
    } catch {
        return false;
    }
};

const markPage = (page: Page): Promise<void> =>
    page.evaluate((marker) => {
        Reflect.set(window, marker, true);
    }, reloadMarker);

const isStillMarked = (page: Page): Promise<boolean> =>
    page.evaluate(
        (marker) => Reflect.get(window, marker) === true,
        reloadMarker
    );

test.describe("nef dev", () => {
    test("applies nefantaris.json, custom.css, assets, and public edits without a restart", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("dev-reload"), "site");
        await writeCustomizedSite(siteDir);
        const configPath = join(siteDir, "nefantaris.json");
        const theme = { source: testThemeDir, version: "local" };
        const dev = await startDev(siteDir);
        const devUrl = dev.url;

        try {
            await page.emulateMedia({ colorScheme: "light" });
            await page.goto(devUrl);
            await waitForHydration(page);
            await expect(page.locator("[data-tagline]")).toHaveText(
                "Made by hand"
            );
            expect(await customProperty(page, "--color-link")).toBe("#0f766e");
            await markPage(page);

            await amendJsonFile(configPath, {
                theme: {
                    ...theme,
                    settings: {
                        ...customSettings,
                        linkColor: "#7c3aed",
                        tagline: "Edited live",
                    },
                },
            });

            await expect
                .poll(() => customProperty(page, "--color-link"))
                .toBe("#7c3aed");
            await expect(page.locator("[data-tagline]")).toHaveText(
                "Edited live"
            );
            expect(await isStillMarked(page)).toBe(true);

            await amendJsonFile(configPath, {
                name: "Renamed Demo",
                nav: [{ label: "Start", href: "/" }],
            });

            await expect(page.locator("header p").first()).toHaveText(
                "Renamed Demo"
            );
            await expect(
                page.getByRole("navigation", { name: "Main" }).getByRole("link")
            ).toHaveText(["Start"]);

            await writeFile(
                join(siteDir, "custom.css"),
                ":root {\n    --color-ink: #4c1d95;\n}\n"
            );

            await expect
                .poll(() => customProperty(page, "--color-ink"))
                .toBe("#4c1d95");

            await writeFile(join(siteDir, "assets", "live.svg"), liveSvg);

            await expect
                .poll(() => contentTypeOf(`${devUrl}/assets/live.svg`))
                .toContain("image/svg+xml");

            await rm(join(siteDir, "assets", "live.svg"));

            await expect
                .poll(() => contentTypeOf(`${devUrl}/assets/live.svg`))
                .not.toContain("image/svg+xml");

            const publicDir = join(siteDir, "public");
            await writeFile(join(publicDir, "hello.txt"), "Hello, public\n");

            await expect
                .poll(() => textOf(`${devUrl}/hello.txt`))
                .toBe("Hello, public\n");

            const iconLink = page.locator('link[rel="icon"]');
            await expect(iconLink).toHaveAttribute("href", "/favicon.png");

            await rm(join(publicDir, "favicon.png"));

            await expect(iconLink).toHaveAttribute("href", "/favicon.svg");

            await writeFile(join(publicDir, "favicon.webp"), liveSvg);

            await expect(iconLink).toHaveAttribute("href", "/favicon.webp");
            await expect(iconLink).toHaveAttribute("type", "image/webp");

            await rm(join(publicDir, "robots.txt"));

            await expect
                .poll(() => textOf(`${devUrl}/robots.txt`))
                .toBe("User-agent: *\nAllow: /\n");

            await amendJsonFile(configPath, { url: "https://example.com" });

            await expect
                .poll(() => textOf(`${devUrl}/robots.txt`))
                .toContain("Sitemap: https://example.com/sitemap.xml");

            await amendJsonFile(configPath, {
                modes: { exclude: ["light"], default: "dark" },
            });

            await expect(page.locator("html")).toHaveAttribute(
                "data-modes",
                "dark"
            );
            await expect(page.locator("html")).toHaveAttribute(
                "data-mode",
                "dark"
            );

            await amendJsonFile(configPath, {
                plugins: ["nefantaris-plugin-missing"],
            });

            await expect
                .poll(dev.output)
                .toContain("nef dev is still serving the last good build.");
            expect(await isServing(devUrl)).toBe(true);
            await expect(page.locator("html")).toHaveAttribute(
                "data-modes",
                "dark"
            );
        } finally {
            dev.stop();
        }
    });

    test("reloads open pages once a queued re-instantiation finishes, after two plugin changes back to back", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("dev-queued"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await writeTestPlugin(join(siteDir, "plugins", testPluginName));
        const configPath = join(siteDir, "nefantaris.json");
        const nefantarisDir = join(siteDir, ".nefantaris");
        const dev = await startDev(siteDir);
        const waitLong = { timeout: 120_000 };
        let loads = 0;
        page.on("load", () => {
            loads += 1;
        });
        const reportedInstance = (): Promise<string> =>
            readFile(join(nefantarisDir, ".dev-instance"), "utf8").catch(
                () => ""
            );
        const firstInstance = await reportedInstance();
        const hasSettledWithoutPlugin = async (): Promise<boolean> => {
            const live: unknown = JSON.parse(
                await readFile(join(nefantarisDir, ".dev-live.json"), "utf8")
            );
            const reported = await reportedInstance();
            return (
                isRecord(live) &&
                isRecord(live.aliases) &&
                !Object.hasOwn(live.aliases, "date-fns") &&
                dev.output().includes("Re-instantiated the preview") &&
                live.instance === reported &&
                reported !== firstInstance
            );
        };

        try {
            await page.goto(`${dev.url}/about`);
            await waitForHydration(page);
            const loadsBefore = loads;

            await amendJsonFile(configPath, { plugins: [testPluginName] });
            await new Promise((resolvePause) => {
                setTimeout(resolvePause, 1000);
            });
            await amendJsonFile(configPath, { plugins: [] });

            await expect.poll(hasSettledWithoutPlugin, waitLong).toBe(true);
            await expect(page.locator("main h1")).toHaveText("About", waitLong);
            await waitForHydration(page);
            expect(loads).toBeGreaterThan(loadsBefore);
            const settledLoads = loads;
            await new Promise((resolvePause) => {
                setTimeout(resolvePause, 3000);
            });
            expect(loads).toBe(settledLoads);
            await expect(page.locator("main h1")).toHaveText("About");
        } finally {
            dev.stop();
        }
    });

    test("syncs child-theme and local theme files live, and re-instantiates on the same port when the theme or plugins change", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const root = await makeTempDir("dev-reinstantiate");
        const themeDir = join(root, "theme");
        const otherThemeDir = join(root, "other-theme");
        const siteDir = join(root, "site");
        await writeThemeDir(themeDir);
        await writeThemeDir(otherThemeDir);
        const otherLayoutPath = join(otherThemeDir, "Layout.tsx");
        await writeFile(
            otherLayoutPath,
            (await readFile(otherLayoutPath, "utf8")).replace(
                "data-template={template}",
                'data-template={template}\n        data-other-theme="one"'
            )
        );
        await writeTempSite(siteDir, { source: themeDir, version: "local" });
        await writeTestPlugin(join(siteDir, "plugins", testPluginName));
        const configPath = join(siteDir, "nefantaris.json");
        const childTemplatePath = join(
            siteDir,
            "child-theme",
            "templates",
            "PageTemplate.tsx"
        );
        const themeManifestPath = join(themeDir, "theme.json");
        const dev = await startDev(siteDir);
        const waitLong = { timeout: 60_000 };

        try {
            await page.goto(`${dev.url}/about`);
            await waitForHydration(page);

            await mkdir(dirname(childTemplatePath), { recursive: true });
            await writeFile(childTemplatePath, childTemplate("first"));

            await expect(
                page.locator('[data-child-template="first"]')
            ).toBeAttached(waitLong);

            await writeFile(
                childTemplatePath,
                childTemplate("broken").replace("</article>", "")
            );

            await expect(page.locator("vite-error-overlay")).toBeAttached(
                waitLong
            );

            await writeFile(childTemplatePath, childTemplate("second"));

            await expect(
                page.locator('[data-child-template="second"]')
            ).toBeAttached(waitLong);
            await expect(page.locator("vite-error-overlay")).toHaveCount(0);

            await rm(join(siteDir, "child-theme"), { recursive: true });

            await expect(page.locator("[data-child-template]")).toHaveCount(
                0,
                waitLong
            );
            await expect(page.locator("main h1")).toHaveText("About");

            const parentTemplatePath = join(
                themeDir,
                "templates",
                "PageTemplate.tsx"
            );
            await writeFile(
                parentTemplatePath,
                (await readFile(parentTemplatePath, "utf8")).replace(
                    "<article>",
                    '<article data-parent-template="edited">'
                )
            );

            await expect(
                page.locator('[data-parent-template="edited"]')
            ).toBeAttached(waitLong);

            const manifestWithAccent = await amendedManifest(themeManifestPath);
            await writeFile(themeManifestPath, manifestWithAccent);

            await expect
                .poll(() => customProperty(page, "--color-accent"), waitLong)
                .toBe("#123456");
            expect(dev.output()).toContain(
                'Re-instantiated the preview with theme "nefantaris-test-theme"'
            );

            await writeFile(themeManifestPath, '{ "name": ');

            await expect
                .poll(dev.output, waitLong)
                .toContain("nef dev is still serving the last good build.");
            expect(dev.output()).toContain(
                `${themeManifestPath} is not valid JSON`
            );
            expect(await isServing(dev.url)).toBe(true);
            expect(await customProperty(page, "--color-accent")).toBe(
                "#123456"
            );

            await writeFile(themeManifestPath, manifestWithAccent);
            await amendJsonFile(configPath, { plugins: [testPluginName] });

            await expect
                .poll(
                    () =>
                        readFile(
                            join(siteDir, ".nefantaris", ".dev-live.json"),
                            "utf8"
                        ),
                    { timeout: 180_000 }
                )
                .toContain("date-fns");
            await expect.poll(() => isServing(dev.url), waitLong).toBe(true);
            await expect(page.locator("main h1")).toHaveText("About", waitLong);
            expect(dev.output()).not.toContain("server restarted.");
            await mkdir(join(siteDir, "child-theme", "components"), {
                recursive: true,
            });
            await writeFile(
                join(siteDir, "child-theme", "components", "Dated.ts"),
                datedModule
            );
            await expect
                .poll(async () => {
                    const response = await fetch(
                        `${dev.url}/src/theme/components/Dated.ts`
                    );
                    return (
                        response.ok &&
                        (await response.text()).includes("date-fns")
                    );
                }, waitLong)
                .toBe(true);

            await amendJsonFile(configPath, {
                theme: { source: otherThemeDir, version: "local" },
            });

            await expect(page.locator('[data-other-theme="one"]')).toBeAttached(
                waitLong
            );

            await writeFile(
                otherLayoutPath,
                (await readFile(otherLayoutPath, "utf8")).replace(
                    'data-other-theme="one"',
                    'data-other-theme="two"'
                )
            );

            await expect(page.locator('[data-other-theme="two"]')).toBeAttached(
                waitLong
            );

            const outputBeforeGitPin = dev.output().length;
            await amendJsonFile(configPath, {
                theme: {
                    source: pathToFileURL(join(root, "missing-repo")).href,
                    version: "v1.0.0",
                },
            });

            await expect
                .poll(() => dev.output().slice(outputBeforeGitPin), waitLong)
                .toContain("nef dev is still serving the last good build.");
            expect(await isServing(dev.url)).toBe(true);
            await expect(
                page.locator('[data-other-theme="two"]')
            ).toBeAttached();
            expect(devUrlIn(dev.output())).toBe(dev.url);
        } finally {
            dev.stop();
        }
    });
});
