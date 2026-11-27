import { expect } from "@playwright/test";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseMarkdown } from "../src/content/markdown.js";
import { isRecord } from "../src/narrow.js";
import { loadThemeManifest } from "../src/themes/manifest.js";
import { runNef } from "./commands";
import { customProperty, servedOrigin, serveDist } from "./servedDist";
import { writeSlidesTheme } from "./slidesTheme";
import { amendJsonFile, makeTempDir, writeTempSite } from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const slidesPage = `---
title: Slides
description: A page that lists images through an image-list block, twice over.
---

:::slides
![A teal placeholder](/assets/photo-teal.webp "Teal")
![An amber placeholder][amber]
:::

:::slides
![A QR code linking to the developer tools site](/assets/qr-code-tools.webp)

A caption that is not an image.
:::

[amber]: /assets/photo-amber.webp
`;

const printOverride = `
@media print {
    :root {
        --color-link: #101112;
    }
}
`;

const writeSlidesSite = async (label: string): Promise<string> => {
    const root = await makeTempDir(label);
    const themeDir = join(root, "theme");
    const siteDir = join(root, "site");
    await writeSlidesTheme(themeDir);
    await appendFile(join(themeDir, "theme.css"), printOverride);
    await writeTempSite(siteDir, { source: themeDir, version: "local" });
    await amendJsonFile(join(siteDir, "nefantaris.json"), {
        theme: {
            source: themeDir,
            version: "local",
            settings: { width: "wide", linkColor: "#7c3aed" },
        },
    });
    const pagesDir = join(siteDir, "content", "pages");
    await mkdir(pagesDir, { recursive: true });
    await writeFile(join(pagesDir, "slides.md"), slidesPage);
    return siteDir;
};

test.describe("image-list blocks", () => {
    test("theme.json accepts an images body and keeps placeholders for markdown bodies", async () => {
        const root = await makeTempDir("images-manifest");
        const themeDir = join(root, "theme");
        await writeSlidesTheme(themeDir);

        expect(
            (await loadThemeManifest(themeDir)).directiveSchemas.slides
        ).toEqual({
            label: "Slides",
            description: null,
            body: "images",
            placeholder: null,
            text: null,
            attributes: {},
        });

        const placeholderDir = join(root, "placeholder-theme");
        await writeSlidesTheme(placeholderDir, {
            placeholder: "![Alt](/assets/photo-teal.webp)",
        });

        await expect(loadThemeManifest(placeholderDir)).rejects.toThrow(
            `${join(placeholderDir, "theme.json")}: "directives.slides.placeholder" needs "body": "markdown"`
        );
    });

    test("parses the images of an image-list block into its node and flags other content", async () => {
        const themeDir = join(await makeTempDir("images-parse"), "theme");
        await writeSlidesTheme(themeDir);
        const manifest = await loadThemeManifest(themeDir);

        const parsed = parseMarkdown(
            slidesPage,
            "slides.md",
            manifest.directiveSchemas
        );

        expect(parsed.body[0]).toMatchObject({
            kind: "directive",
            name: "slides",
            images: [
                {
                    src: "/assets/photo-teal.webp",
                    alt: "A teal placeholder",
                    title: "Teal",
                },
                {
                    src: "/assets/photo-amber.webp",
                    alt: "An amber placeholder",
                    title: null,
                },
            ],
        });
        expect(parsed.body[1]).toMatchObject({
            kind: "directive",
            name: "slides",
            images: [
                {
                    src: "/assets/qr-code-tools.webp",
                    alt: "A QR code linking to the developer tools site",
                    title: null,
                },
            ],
        });
        expect(parsed.directiveUses).toEqual([
            { name: "slides", attributes: {}, line: 6 },
            {
                name: "slides",
                attributes: {},
                line: 11,
                hasNonImageBody: true,
            },
        ]);
        const columns = parseMarkdown(
            "---\ntitle: Columns\n---\n\n:::columns\n![Alt](/a.webp)\n:::\n",
            "columns.md",
            manifest.directiveSchemas
        );
        expect(columns.body[0]).not.toHaveProperty("images");
    });

    test("nef inspect and nef doctor see the images body", async () => {
        const siteDir = await writeSlidesSite("images-doctor");

        const inspection = await runNef(["inspect", siteDir, "--json"]);
        const doctor = await runNef(["doctor", siteDir, "--json"]);

        expect(inspection.exitCode, inspection.stderr).toBe(0);
        expect(JSON.parse(inspection.stdout)).toHaveProperty(
            "directiveSchemas.slides.body",
            "images"
        );
        const report: unknown = JSON.parse(doctor.stdout);
        if (!isRecord(report) || !Array.isArray(report.findings)) {
            throw new Error(`no report: ${doctor.stderr}`);
        }
        expect(
            report.findings.flatMap((finding: unknown) =>
                isRecord(finding) &&
                typeof finding.rule === "string" &&
                finding.rule.startsWith("directives/")
                    ? [
                          `${String(finding.severity)} ${finding.rule} ${String(finding.file)}:${String(finding.line)}`,
                      ]
                    : []
            )
        ).toEqual([
            "advice directives/non-image-body content/pages/slides.md:11",
        ]);
    });

    test("an image-list component receives typed images and settings, and an unlayered theme rule beats a setting", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const siteDir = await writeSlidesSite("images-build");

        const result = await runNef(["build", siteDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        const distDir = join(siteDir, "dist");
        const html = await readFile(
            join(distDir, "slides", "index.html"),
            "utf8"
        );
        expect(html).toContain(
            '<ul data-directive="slides" data-width="wide"><li><img src="/assets/photo-teal.webp" alt="A teal placeholder" title="Teal"/></li><li><img src="/assets/photo-amber.webp" alt="An amber placeholder"/></li></ul>'
        );
        expect(html).not.toContain("data-nef-line");
        expect(result.stderr).toContain("[directives/non-image-body]");

        await page.emulateMedia({ colorScheme: "light" });
        await serveDist(page, distDir);
        await page.goto(`${servedOrigin}/slides`);
        await waitForHydration(page);

        await expect(
            page.locator('[data-directive="slides"]').first()
        ).toHaveAttribute("data-width", "wide");
        expect(await customProperty(page, "--color-link")).toBe("#7c3aed");

        await page.emulateMedia({ media: "print" });

        expect(await customProperty(page, "--color-link")).toBe("#101112");
    });
});
