import { expect, type Frame, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listFiles } from "../src/listFiles.js";
import { isRecord } from "../src/narrow.js";
import { runNef } from "./commands";
import { startDev, startNefServer } from "./devServer";
import { fixtureSiteDir } from "./fixtureSite";
import { writeSlidesTheme } from "./slidesTheme";
import {
    makeTempDir,
    testThemeDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";

type Message = Record<string, unknown>;

const previewWidth = 1000;
const phoneWidth = 600;
const bridgeScriptPath = "/editor/bridge.ts";
const markdownFile = "content/pages/markdown.md";
const reloadMarker = "nefantarisBridgeMarker";
const bridgeTraces = [
    "data-nef-line",
    "nefantaris:ready",
    "editor/bridge",
    "routeSources",
];

const freshPage = `---
title: Fresh
description: A page written while the editor preview was open.
---

Written while the preview was open.
`;

const blocksPage = `---
title: Blocks
description: A page whose blocks render markup of their own around and instead of markdown.
---

An opening paragraph.

:::slides
![A teal placeholder](/assets/photo-teal.webp)
![An amber placeholder](/assets/photo-amber.webp)
:::

::::columns{gap="wide"}
:::column{heading="Left"}
The left column.
:::
::::
`;

const responsiveStylesheet = `[data-part="content"] h2 {
    font-size: 30px;
    letter-spacing: 1px;
}

@media (width < 48rem) {
    [data-part="content"] h2 {
        font-size: 20px;
    }

    [data-part="nav"] a + a {
        display: none;
    }
}
`;

const styleKeys = [
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "line-height",
    "letter-spacing",
    "text-transform",
    "text-align",
    "text-decoration-line",
    "color",
    "background-color",
    "background-image",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "width",
    "max-width",
    "height",
    "display",
    "row-gap",
    "column-gap",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-style",
    "border-right-style",
    "border-bottom-style",
    "border-left-style",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "opacity",
    "box-shadow",
];

const tailwindBreakpointPattern = /--breakpoint-([\w-]+):\s*([\d.]+)rem;/g;

const breakpointOverrides = `
@theme {
    --breakpoint-2xl: initial;
    --breakpoint-tablet: 600px;
    --breakpoint-md: 50em;
}

:root {
    --breakpoint-sm: 1px;
}
`;

const breakpointReset = `
@theme {
    --breakpoint-*: initial;
    --breakpoint-desk: 64rem;
    --breakpoint-phone: 30rem;
}
`;

const throwingTemplate = `const PageTemplate = () => {
    throw new Error("The page template exploded");
};

export default PageTemplate;
`;

const framingPage = (url: string): string => `<!doctype html>
<html lang="en">
    <head>
        <title>Editor</title>
        <script>
            window.received = [];
            window.addEventListener("message", (event) => {
                window.received.push(event.data);
            });
        </script>
    </head>
    <body>
        <iframe
            id="preview"
            title="Preview"
            src="${url}"
            style="width: ${String(previewWidth)}px; height: 700px; border: 0"
        ></iframe>
    </body>
</html>`;

const receivedMessages = async (page: Page): Promise<Message[]> => {
    const received: unknown = await page.evaluate(() =>
        Reflect.get(window, "received")
    );
    return Array.isArray(received)
        ? received.flatMap((message: unknown) =>
              isRecord(message) ? [message] : []
          )
        : [];
};

const messagesOfType = async (page: Page, type: string): Promise<Message[]> =>
    (await receivedMessages(page)).filter((message) => message.type === type);

const lastOfType = async (
    page: Page,
    type: string
): Promise<Message | undefined> => (await messagesOfType(page, type)).at(-1);

const countOfType = async (page: Page, type: string): Promise<number> =>
    (await messagesOfType(page, type)).length;

const sendToPreview = (page: Page, message: Message): Promise<void> =>
    page.evaluate((data) => {
        document.querySelector("iframe")?.contentWindow?.postMessage(data, "*");
    }, message);

const previewFrame = (page: Page): Frame => {
    const frame = page
        .frames()
        .find((candidate) => candidate !== page.mainFrame());
    if (frame === undefined) {
        throw new Error("the preview frame is missing");
    }
    return frame;
};

const inspectSelector = async (
    page: Page,
    selector: string
): Promise<Message | undefined> => {
    const count = await countOfType(page, "nefantaris:inspected");
    await sendToPreview(page, {
        type: "nefantaris:inspect-selector",
        protocol: 1,
        selector,
    });
    await expect
        .poll(() => countOfType(page, "nefantaris:inspected"))
        .toBe(count + 1);
    return lastOfType(page, "nefantaris:inspected");
};

const resizePreview = (page: Page, width: number): Promise<void> =>
    page.locator("#preview").evaluate((element, nextWidth) => {
        element.style.width = `${String(nextWidth)}px`;
    }, width);

const inspectBreakpoints = async (siteDir: string): Promise<unknown> => {
    const result = await runNef(["inspect", siteDir, "--json"]);
    expect(result.exitCode, result.stderr).toBe(0);
    const inspection: unknown = JSON.parse(result.stdout);
    return isRecord(inspection) ? inspection.breakpoints : undefined;
};

const roundTrip = async (page: Page): Promise<void> => {
    const readyCount = await countOfType(page, "nefantaris:ready");
    await sendToPreview(page, { type: "nefantaris:ping", protocol: 1 });
    await expect
        .poll(() => countOfType(page, "nefantaris:ready"))
        .toBe(readyCount + 1);
};

const firstHeadingLine = async (siteDir: string): Promise<number> =>
    (await readFile(join(siteDir, markdownFile), "utf8"))
        .split("\n")
        .findIndex((line) => line.startsWith("## ")) + 1;

const filesContaining = async (
    dir: string,
    needle: string
): Promise<string[]> => {
    const matches: string[] = [];
    for (const file of await listFiles(dir)) {
        if ((await readFile(join(dir, file), "utf8")).includes(needle)) {
            matches.push(file);
        }
    }
    return matches;
};

test.describe("nef dev --editor", () => {
    test("talks to the framing editor: ready, routes, select mode, and highlights", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("editor-bridge"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        const headingLine = await firstHeadingLine(siteDir);
        const dev = await startDev(siteDir, ["--editor"]);

        try {
            await page.setContent(framingPage(`${dev.url}/markdown`));
            await expect
                .poll(() => lastOfType(page, "nefantaris:ready"), {
                    timeout: 60_000,
                })
                .toEqual({
                    type: "nefantaris:ready",
                    protocol: 1,
                    route: "/markdown",
                    file: markdownFile,
                    viewportWidth: previewWidth,
                });
            const frame = page.frameLocator("#preview");
            const heading = frame.locator('[data-part="content"] h2').first();
            await expect(heading).toHaveAttribute(
                "data-nef-line",
                String(headingLine)
            );
            await previewFrame(page).evaluate((marker) => {
                Reflect.set(window, marker, true);
            }, reloadMarker);

            await sendToPreview(page, {
                type: "nefantaris:select-mode",
                protocol: 1,
                active: true,
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:select-mode"))
                .toEqual({
                    type: "nefantaris:select-mode",
                    protocol: 1,
                    active: true,
                });

            await heading.hover();
            await expect(
                frame.locator("nefantaris-editor-overlay .label")
            ).toHaveText("h2 · content");

            await heading.click();
            await expect
                .poll(() => lastOfType(page, "nefantaris:selected"))
                .toMatchObject({
                    protocol: 1,
                    route: "/markdown",
                    file: markdownFile,
                    line: headingLine,
                    tag: "h2",
                    parts: ["main", "content"],
                    inContent: true,
                    selectors: [
                        '[data-part="content"] h2',
                        '[data-part="main"] h2',
                        "h2",
                    ],
                    viewportWidth: previewWidth,
                });
            const selection = await lastOfType(page, "nefantaris:selected");
            expect(selection?.rect).toMatchObject({
                x: expect.any(Number),
                y: expect.any(Number),
                width: expect.any(Number),
                height: expect.any(Number),
            });
            await expect(
                frame.locator("nefantaris-editor-overlay .selected")
            ).toHaveCount(1);

            await frame
                .getByRole("navigation", { name: "Main" })
                .getByRole("link", { name: "About" })
                .click();
            await expect
                .poll(() => lastOfType(page, "nefantaris:selected"))
                .toMatchObject({
                    tag: "a",
                    parts: ["site-header", "nav"],
                    inContent: false,
                    line: null,
                    selectors: [
                        '[data-part="nav"] a',
                        '[data-part="site-header"] a',
                        "a",
                    ],
                });
            expect(previewFrame(page).url()).toBe(`${dev.url}/markdown`);
            expect(await countOfType(page, "nefantaris:route")).toBe(0);

            await previewFrame(page).evaluate(() => {
                window.postMessage(
                    {
                        type: "nefantaris:select-mode",
                        protocol: 1,
                        active: false,
                    },
                    "*"
                );
            });
            await sendToPreview(page, {
                type: "nefantaris:select-mode",
                protocol: 2,
                active: false,
            });
            await roundTrip(page);
            expect(await lastOfType(page, "nefantaris:select-mode")).toEqual({
                type: "nefantaris:select-mode",
                protocol: 1,
                active: true,
            });

            await page.keyboard.press("Escape");
            await expect
                .poll(() => lastOfType(page, "nefantaris:select-mode"))
                .toMatchObject({ active: false });
            await expect(
                frame.locator("nefantaris-editor-overlay")
            ).toHaveCount(0);

            await frame
                .getByRole("navigation", { name: "Main" })
                .getByRole("link", { name: "About" })
                .click();
            await expect
                .poll(() => lastOfType(page, "nefantaris:route"))
                .toEqual({
                    type: "nefantaris:route",
                    protocol: 1,
                    route: "/about",
                    file: "content/pages/about.md",
                });

            const paragraphs = frame.locator('[data-part="content"] p');
            const paragraphCount = await paragraphs.count();
            expect(paragraphCount).toBeGreaterThan(0);
            await sendToPreview(page, {
                type: "nefantaris:highlight",
                protocol: 1,
                selector: '[data-part="content"] p',
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:highlighted"))
                .toEqual({
                    type: "nefantaris:highlighted",
                    protocol: 1,
                    selector: '[data-part="content"] p',
                    count: paragraphCount,
                    valid: true,
                    visible: paragraphCount,
                });
            await expect(
                frame.locator("nefantaris-editor-overlay .highlight")
            ).toHaveCount(paragraphCount);

            await sendToPreview(page, {
                type: "nefantaris:highlight",
                protocol: 1,
                selector: "p[",
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:highlighted"))
                .toMatchObject({
                    selector: "p[",
                    count: 0,
                    valid: false,
                    visible: 0,
                });

            await sendToPreview(page, {
                type: "nefantaris:highlight",
                protocol: 1,
                selector: null,
            });
            await expect(
                frame.locator("nefantaris-editor-overlay")
            ).toHaveCount(0);

            await writeFile(
                join(siteDir, "content", "pages", "fresh.md"),
                freshPage
            );
            await expect
                .poll(
                    async () => {
                        await previewFrame(page).evaluate(() => {
                            history.pushState(null, "", "/about");
                            history.pushState(null, "", "/fresh");
                        });
                        return (await lastOfType(page, "nefantaris:route"))
                            ?.file;
                    },
                    { timeout: 60_000 }
                )
                .toBe("content/pages/fresh.md");
            await expect(frame.locator("main h1")).toHaveText("Fresh");
            expect(
                await previewFrame(page).evaluate(
                    (marker) => Reflect.get(window, marker) === true,
                    reloadMarker
                )
            ).toBe(true);
        } finally {
            dev.stop();
        }
    });

    test("reports computed styles, inspects selectors, and recomputes when the preview is resized", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("editor-styles"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await writeFile(join(siteDir, "custom.css"), responsiveStylesheet);
        const dev = await startDev(siteDir, ["--editor"]);

        try {
            await page.setContent(framingPage(`${dev.url}/markdown`));
            await expect
                .poll(() => lastOfType(page, "nefantaris:ready"), {
                    timeout: 60_000,
                })
                .toMatchObject({ route: "/markdown" });
            const frame = page.frameLocator("#preview");
            const headings = frame.locator('[data-part="content"] h2');
            const headingCount = await headings.count();
            expect(headingCount).toBeGreaterThan(1);
            const navLinks = frame.locator('[data-part="nav"] a');
            const navLinkCount = await navLinks.count();
            expect(navLinkCount).toBeGreaterThan(1);

            await sendToPreview(page, {
                type: "nefantaris:select-mode",
                protocol: 1,
                active: true,
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:select-mode"))
                .toMatchObject({ active: true });
            await headings.nth(1).click();
            await expect
                .poll(() => lastOfType(page, "nefantaris:selected"))
                .toMatchObject({ tag: "h2" });
            const styles = (await lastOfType(page, "nefantaris:selected"))
                ?.styles;
            expect(isRecord(styles) ? Object.keys(styles) : []).toEqual(
                styleKeys
            );
            expect(styles).toMatchObject({
                "font-size": "30px",
                "letter-spacing": "1px",
                display: "block",
                "max-width": "none",
            });
            expect(
                Object.values(isRecord(styles) ? styles : {}).every(
                    (value) => typeof value === "string"
                )
            ).toBe(true);

            const headingSelector = '[data-part="content"] h2';
            const inspected = await inspectSelector(page, headingSelector);
            expect(inspected).toMatchObject({
                type: "nefantaris:inspected",
                protocol: 1,
                selector: headingSelector,
                valid: true,
                count: headingCount,
                visible: headingCount,
                viewportWidth: previewWidth,
            });
            expect(inspected?.styles).toEqual(styles);

            expect(await inspectSelector(page, '[data-part="hero"]')).toEqual({
                type: "nefantaris:inspected",
                protocol: 1,
                selector: '[data-part="hero"]',
                valid: true,
                count: 0,
                visible: 0,
                styles: null,
                viewportWidth: previewWidth,
            });
            expect(await inspectSelector(page, "h2[")).toEqual({
                type: "nefantaris:inspected",
                protocol: 1,
                selector: "h2[",
                valid: false,
                count: 0,
                visible: 0,
                styles: null,
                viewportWidth: previewWidth,
            });

            await navLinks.nth(1).click();
            await expect
                .poll(() => lastOfType(page, "nefantaris:selected"))
                .toMatchObject({ tag: "a", parts: ["site-header", "nav"] });
            const navSelector = '[data-part="nav"] a';
            await sendToPreview(page, {
                type: "nefantaris:highlight",
                protocol: 1,
                selector: navSelector,
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:highlighted"))
                .toEqual({
                    type: "nefantaris:highlighted",
                    protocol: 1,
                    selector: navSelector,
                    count: navLinkCount,
                    valid: true,
                    visible: navLinkCount,
                });
            const overlay = frame.locator("nefantaris-editor-overlay");
            await expect(overlay.locator(".highlight")).toHaveCount(
                navLinkCount
            );
            await expect(overlay.locator(".selected")).toHaveCount(1);
            expect(await countOfType(page, "nefantaris:viewport")).toBe(0);

            await resizePreview(page, phoneWidth);
            await expect
                .poll(() => lastOfType(page, "nefantaris:viewport"))
                .toEqual({
                    type: "nefantaris:viewport",
                    protocol: 1,
                    viewportWidth: phoneWidth,
                });
            await expect
                .poll(() => lastOfType(page, "nefantaris:highlighted"))
                .toEqual({
                    type: "nefantaris:highlighted",
                    protocol: 1,
                    selector: navSelector,
                    count: navLinkCount,
                    valid: true,
                    visible: 1,
                });
            await expect(overlay.locator(".highlight")).toHaveCount(1);
            await expect(overlay.locator(".selected")).toHaveCount(0);
            expect(await inspectSelector(page, headingSelector)).toMatchObject({
                count: headingCount,
                visible: headingCount,
                viewportWidth: phoneWidth,
                styles: { "font-size": "20px", "letter-spacing": "1px" },
            });
            expect(
                await inspectSelector(page, `${navSelector} + a`)
            ).toMatchObject({
                valid: true,
                count: navLinkCount - 1,
                visible: 0,
                styles: { display: "none" },
            });

            await resizePreview(page, previewWidth);
            await expect
                .poll(() => lastOfType(page, "nefantaris:viewport"))
                .toMatchObject({ viewportWidth: previewWidth });
            await expect
                .poll(() => lastOfType(page, "nefantaris:highlighted"))
                .toMatchObject({ visible: navLinkCount });
            await expect(overlay.locator(".highlight")).toHaveCount(
                navLinkCount
            );
            await expect(overlay.locator(".selected")).toHaveCount(1);
            expect(await countOfType(page, "nefantaris:viewport")).toBe(2);
            expect(await inspectSelector(page, headingSelector)).toMatchObject({
                viewportWidth: previewWidth,
                styles: { "font-size": "30px" },
            });
        } finally {
            dev.stop();
        }
    });

    test("nef inspect reports the theme's breakpoints", async () => {
        const siteDir = join(await makeTempDir("editor-breakpoints"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        const tailwindTheme = await readFile(
            join(
                fixtureSiteDir,
                ".nefantaris",
                "node_modules",
                "tailwindcss",
                "theme.css"
            ),
            "utf8"
        );
        const tailwindBreakpoints = [
            ...tailwindTheme.matchAll(tailwindBreakpointPattern),
        ].map(([, name, rem]) => ({ name, minWidth: Number(rem) * 16 }));
        expect(tailwindBreakpoints.length).toBeGreaterThan(0);

        expect(await inspectBreakpoints(siteDir)).toEqual([
            { name: "sm", minWidth: 640 },
            { name: "md", minWidth: 768 },
            { name: "lg", minWidth: 1024 },
            { name: "xl", minWidth: 1280 },
            { name: "2xl", minWidth: 1536 },
        ]);
        expect(await inspectBreakpoints(siteDir)).toEqual(tailwindBreakpoints);

        const themeStylesheet = await readFile(
            join(testThemeDir, "theme.css"),
            "utf8"
        );
        const childThemeDir = join(siteDir, "child-theme");
        await mkdir(childThemeDir, { recursive: true });
        await writeFile(
            join(childThemeDir, "theme.css"),
            `${themeStylesheet}${breakpointOverrides}`
        );
        expect(await inspectBreakpoints(siteDir)).toEqual([
            { name: "tablet", minWidth: 600 },
            { name: "sm", minWidth: 640 },
            { name: "md", minWidth: 800 },
            { name: "lg", minWidth: 1024 },
            { name: "xl", minWidth: 1280 },
        ]);

        await writeFile(
            join(childThemeDir, "theme.css"),
            `${themeStylesheet}${breakpointReset}`
        );
        expect(await inspectBreakpoints(siteDir)).toEqual([
            { name: "phone", minWidth: 480 },
            { name: "desk", minWidth: 1024 },
        ]);
    });

    test("reports build and runtime errors and when they clear", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("editor-errors"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        const layoutSource = await readFile(
            join(testThemeDir, "Layout.tsx"),
            "utf8"
        );
        const brokenLayout = `${layoutSource}\nconst broken = (;\n`;
        const brokenLine = layoutSource.split("\n").length + 1;
        const childThemeDir = join(siteDir, "child-theme");
        const childLayout = join(childThemeDir, "Layout.tsx");
        const childTemplate = join(
            childThemeDir,
            "templates",
            "PageTemplate.tsx"
        );
        await mkdir(join(childThemeDir, "templates"), { recursive: true });
        await writeFile(childLayout, layoutSource);
        const dev = await startDev(siteDir, ["--editor"]);
        const buildError = {
            type: "nefantaris:error",
            protocol: 1,
            kind: "build",
            message: expect.stringContaining("Unexpected token"),
            file: "child-theme/Layout.tsx",
            line: brokenLine,
            column: 17,
        };
        const cleared = { type: "nefantaris:error-cleared", protocol: 1 };

        try {
            await page.setContent(framingPage(`${dev.url}/about`));
            await expect
                .poll(() => lastOfType(page, "nefantaris:ready"), {
                    timeout: 60_000,
                })
                .toMatchObject({ route: "/about" });
            const frame = page.frameLocator("#preview");
            const heading = frame.locator("main h1");
            await expect(heading).toHaveText("About");

            await writeFile(childLayout, brokenLayout);
            await expect
                .poll(() => lastOfType(page, "nefantaris:error"), {
                    timeout: 60_000,
                })
                .toEqual(buildError);
            expect(await countOfType(page, "nefantaris:error-cleared")).toBe(0);

            await writeFile(childLayout, layoutSource);
            await expect
                .poll(() => receivedMessages(page).then((all) => all.at(-1)), {
                    timeout: 60_000,
                })
                .toEqual(cleared);
            await expect(heading).toHaveText("About");

            await writeFile(childTemplate, throwingTemplate);
            await expect
                .poll(() => lastOfType(page, "nefantaris:error"), {
                    timeout: 60_000,
                })
                .toEqual({
                    type: "nefantaris:error",
                    protocol: 1,
                    kind: "runtime",
                    message: "Error: The page template exploded",
                    file: "child-theme/templates/PageTemplate.tsx",
                    line: 2,
                    column: 11,
                });

            await rm(childTemplate);
            await expect
                .poll(() => countOfType(page, "nefantaris:error-cleared"), {
                    timeout: 60_000,
                })
                .toBe(2);
            await expect(heading).toHaveText("About");

            await writeFile(childLayout, brokenLayout);
            await expect
                .poll(() => receivedMessages(page).then((all) => all.at(-1)), {
                    timeout: 60_000,
                })
                .toEqual(buildError);
            const readyCount = await countOfType(page, "nefantaris:ready");
            await previewFrame(page).evaluate(() => {
                location.reload();
            });
            await expect
                .poll(() => countOfType(page, "nefantaris:ready"), {
                    timeout: 60_000,
                })
                .toBe(readyCount + 1);
            await expect
                .poll(() => receivedMessages(page).then((all) => all.at(-1)), {
                    timeout: 60_000,
                })
                .toEqual(buildError);

            await writeFile(childLayout, layoutSource);
            await expect
                .poll(() => receivedMessages(page).then((all) => all.at(-1)), {
                    timeout: 60_000,
                })
                .toEqual(cleared);
            await expect(heading).toHaveText("About");
            expect(await countOfType(page, "nefantaris:error-cleared")).toBe(3);
        } finally {
            dev.stop();
        }
    });

    test("reports a block's own start line for a click anywhere in its output", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const root = await makeTempDir("editor-blocks");
        const themeDir = join(root, "theme");
        const siteDir = join(root, "site");
        await writeSlidesTheme(themeDir);
        await writeTempSite(siteDir, { source: themeDir, version: "local" });
        await writeFile(
            join(siteDir, "content", "pages", "blocks.md"),
            blocksPage
        );
        const dev = await startDev(siteDir, ["--editor"]);

        try {
            await page.setContent(framingPage(`${dev.url}/blocks`));
            await expect
                .poll(() => lastOfType(page, "nefantaris:ready"), {
                    timeout: 60_000,
                })
                .toMatchObject({ route: "/blocks" });
            const frame = page.frameLocator("#preview");
            await sendToPreview(page, {
                type: "nefantaris:select-mode",
                protocol: 1,
                active: true,
            });
            await expect
                .poll(() => lastOfType(page, "nefantaris:select-mode"))
                .toMatchObject({ active: true });
            const selectedLine = async (
                target: ReturnType<typeof frame.locator>
            ): Promise<unknown> => {
                const count = await countOfType(page, "nefantaris:selected");
                await target.click();
                await expect
                    .poll(() => countOfType(page, "nefantaris:selected"))
                    .toBe(count + 1);
                return (await lastOfType(page, "nefantaris:selected"))?.line;
            };

            expect(
                await selectedLine(
                    frame.getByRole("img", { name: "An amber placeholder" })
                )
            ).toBe(8);
            expect(
                await selectedLine(frame.locator('[data-directive="slides"]'))
            ).toBe(8);
            expect(
                await selectedLine(frame.getByRole("heading", { name: "Left" }))
            ).toBe(14);
            expect(
                await selectedLine(frame.getByText("The left column."))
            ).toBe(15);
            expect(
                await selectedLine(frame.getByText("An opening paragraph."))
            ).toBe(6);
            await expect(
                frame.locator(
                    '[data-directive="slides"], [data-directive="columns"], [data-directive="column"]'
                )
            ).toHaveCount(3);
            await expect(
                frame.locator("[data-directive][data-nef-line]")
            ).toHaveCount(0);
            const content = frame.locator('[data-part="content"]');
            expect(
                await content.evaluate((element) =>
                    [...element.children].map((child) => child.localName)
                )
            ).toEqual(["p", "ul", "div"]);
        } finally {
            dev.stop();
        }
    });

    test("stays inert outside a frame", async ({ page }) => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("editor-unframed"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        const dev = await startDev(siteDir, ["--editor"]);

        try {
            await page.goto(`${dev.url}/markdown`);
            await expect(page.locator("main h1")).toHaveText(
                "Markdown reference"
            );
            await expect(
                page.locator(`script[src="${bridgeScriptPath}"]`)
            ).toBeAttached();
            await expect(
                page.locator("[data-nef-line]").first()
            ).toBeAttached();
            await page.evaluate(() => {
                window.postMessage(
                    {
                        type: "nefantaris:select-mode",
                        protocol: 1,
                        active: true,
                    },
                    "*"
                );
            });
            await page.locator("main h2").first().hover();
            await page.locator("main h2").first().click();

            await expect(page.locator("nefantaris-editor-overlay")).toHaveCount(
                0
            );
        } finally {
            dev.stop();
        }
    });

    test("never reaches nef build, nef eject, plain nef dev, or nef theme dev", async () => {
        test.setTimeout(420_000);
        const root = await makeTempDir("editor-absent");
        const siteDir = join(root, "site");
        const themeDir = join(root, "theme");
        const nefantarisDir = join(siteDir, ".nefantaris");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await writeThemeDir(themeDir);

        const editorDev = await startDev(siteDir, ["--editor"]);
        try {
            expect(
                await readFile(join(nefantarisDir, "index.html"), "utf8")
            ).toContain(bridgeScriptPath);
            expect(existsSync(join(nefantarisDir, "editor", "bridge.ts"))).toBe(
                true
            );
            expect(
                await readFile(
                    join(nefantarisDir, "editor", "sources.ts"),
                    "utf8"
                )
            ).toContain(`"/markdown": "${markdownFile}"`);
            expect(
                await readFile(
                    join(nefantarisDir, "src", "generated", "content.ts"),
                    "utf8"
                )
            ).toContain("data-nef-line");
        } finally {
            editorDev.stop();
        }

        const build = await runNef(["build", siteDir]);

        expect(build.exitCode, build.stderr).toBe(0);
        expect(existsSync(join(nefantarisDir, "editor"))).toBe(false);
        expect(
            await readFile(join(nefantarisDir, "index.html"), "utf8")
        ).not.toContain(bridgeScriptPath);
        for (const needle of bridgeTraces) {
            expect(
                await filesContaining(join(siteDir, "dist"), needle)
            ).toEqual([]);
        }

        const outDir = join(root, "ejected");
        const eject = await runNef(["eject", siteDir, "--out", outDir]);

        expect(eject.exitCode, eject.stderr).toBe(0);
        expect(existsSync(join(outDir, "editor"))).toBe(false);
        for (const needle of bridgeTraces) {
            expect(await filesContaining(outDir, needle)).toEqual([]);
        }
        const ejectedTsconfig: unknown = JSON.parse(
            await readFile(join(outDir, "tsconfig.json"), "utf8")
        );
        expect(ejectedTsconfig).toHaveProperty("include", ["src"]);

        const plainDev = await startDev(siteDir);
        try {
            const html = await (await fetch(`${plainDev.url}/`)).text();
            expect(html).toContain("/src/main.tsx");
            expect(html).not.toContain(bridgeScriptPath);
            expect(
                await (
                    await fetch(`${plainDev.url}/src/generated/content.ts`)
                ).text()
            ).not.toContain("data-nef-line");
            expect(existsSync(join(nefantarisDir, "editor"))).toBe(false);
        } finally {
            plainDev.stop();
        }

        const themeDev = await startNefServer(["theme", "dev", themeDir]);
        try {
            const html = await (await fetch(`${themeDev.url}/`)).text();
            expect(html).toContain("/src/main.tsx");
            expect(html).not.toContain(bridgeScriptPath);
            expect(existsSync(join(themeDir, ".nefantaris", "editor"))).toBe(
                false
            );
        } finally {
            themeDev.stop();
        }
    });
});
