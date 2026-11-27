import { expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseMarkdown } from "../src/content/markdown.js";
import { directiveSource } from "../src/directives/syntax.js";
import { isRecord } from "../src/narrow.js";
import { loadThemeManifest } from "../src/themes/manifest.js";
import { runNef } from "./commands";
import { childThemeSidecar, writeCustomizedSite } from "./customizedSite";
import {
    amendJsonFile,
    makeTempDir,
    testThemeDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";

const gap = {
    type: "select",
    label: "Gap",
    options: [
        { value: "narrow", label: "Narrow" },
        { value: "wide", label: "Wide" },
    ],
};

const columns = (patch: Record<string, unknown>): Record<string, unknown> => ({
    gallery: "directives/Gallery.tsx",
    columns: { path: "directives/Columns.tsx", ...patch },
});

const malformedDirectives: {
    name: string;
    directives: unknown;
    error: string;
}[] = [
    {
        name: "an entry that is neither a path nor an object",
        directives: { gallery: 7 },
        error: '"directives.gallery" must be a path or an object with a "path"',
    },
    {
        name: "an object with no path",
        directives: { columns: { label: "Columns" } },
        error: '"directives.columns.path" must be a non-empty string',
    },
    {
        name: "a path that does not exist",
        directives: { columns: { path: "directives/Nope.tsx" } },
        error: '"directives.columns.path" is "directives/Nope.tsx", which does not exist',
    },
    {
        name: "an unknown key",
        directives: columns({ icon: "grid" }),
        error: '"directives.columns.icon" is not a recognised key',
    },
    {
        name: "a body outside the vocabulary",
        directives: columns({ body: "inline" }),
        error: '"directives.columns.body" must be one of "none", "markdown"',
    },
    {
        name: "a placeholder on a block without a body",
        directives: columns({ body: "none", placeholder: "Text" }),
        error: '"directives.columns.placeholder" needs "body": "markdown"',
    },
    {
        name: "an attribute name that is not a name",
        directives: columns({ attributes: { "2col": gap } }),
        error: '"directives.columns.attributes.2col" must start with a letter',
    },
    {
        name: "an attribute type outside the vocabulary",
        directives: columns({
            attributes: { gap: { ...gap, type: "number" } },
        }),
        error: '"directives.columns.attributes.gap.type" must be one of "text", "select", "boolean", "image", "url"',
    },
    {
        name: "a key that belongs to another attribute type",
        directives: columns({
            attributes: { gap: { ...gap, multiline: true } },
        }),
        error: '"directives.columns.attributes.gap.multiline" is not a recognised key',
    },
    {
        name: "a select default that is not offered",
        directives: columns({
            attributes: { gap: { ...gap, default: "huge" } },
        }),
        error: '"directives.columns.attributes.gap.default" must be one of "narrow", "wide"',
    },
    {
        name: "a url default that is not a route or URL",
        directives: columns({
            attributes: {
                href: { type: "url", label: "Link", default: "about" },
            },
        }),
        error: '"directives.columns.attributes.href.default" must be a path starting with "/" such as "/about" or an absolute URL',
    },
    {
        name: "a boolean default that is a string",
        directives: columns({
            attributes: {
                wide: { type: "boolean", label: "Wide", default: "yes" },
            },
        }),
        error: '"directives.columns.attributes.wide.default" must be true or false',
    },
    {
        name: "a select example that is not offered",
        directives: columns({
            attributes: { gap: { ...gap, example: "huge" } },
        }),
        error: '"directives.columns.attributes.gap.example" must be one of "narrow", "wide"',
    },
    {
        name: "a boolean example that is a string",
        directives: columns({
            attributes: {
                wide: { type: "boolean", label: "Wide", example: "true" },
            },
        }),
        error: '"directives.columns.attributes.wide.example" must be true or false',
    },
    {
        name: "an image example that is not a path or https URL",
        directives: columns({
            attributes: {
                photo: { type: "image", label: "Photo", example: "photo.webp" },
            },
        }),
        error: '"directives.columns.attributes.photo.example" must be a path starting with "/"',
    },
    {
        name: "alt text on an attribute that is not an image",
        directives: columns({
            attributes: {
                caption: { type: "text", label: "Caption", alt: "caption" },
            },
        }),
        error: '"directives.columns.attributes.caption.alt" is not a recognised key',
    },
    {
        name: "an image whose alt attribute is not declared",
        directives: columns({
            attributes: {
                photo: { type: "image", label: "Photo", alt: "photoAlt" },
            },
        }),
        error: '"directives.columns.attributes.photo.alt" is "photoAlt", which "directives.columns.attributes" does not declare',
    },
    {
        name: "an image whose alt attribute is not text",
        directives: columns({
            attributes: {
                photo: { type: "image", label: "Photo", alt: "gap" },
                gap,
            },
        }),
        error: '"directives.columns.attributes.photo.alt" is "gap", a "select" attribute — alt text needs a "text" attribute',
    },
    {
        name: "two images sharing one alt attribute",
        directives: columns({
            attributes: {
                photo: { type: "image", label: "Photo", alt: "photoAlt" },
                thumb: { type: "image", label: "Thumb", alt: "photoAlt" },
                photoAlt: { type: "text", label: "Description" },
            },
        }),
        error: '"directives.columns.attributes.thumb.alt" is "photoAlt", which "directives.columns.attributes.photo.alt" already names',
    },
    {
        name: "inline text on a block with a body",
        directives: columns({ text: { label: "Text" } }),
        error: '"directives.columns.text" needs "body": "none"',
    },
    {
        name: "inline text without a label",
        directives: columns({ body: "none", text: { required: true } }),
        error: '"directives.columns.text.label" must be a non-empty string',
    },
    {
        name: "an unknown key in inline text",
        directives: columns({
            body: "none",
            text: { label: "Text", default: "Go" },
        }),
        error: '"directives.columns.text.default" is not a recognised key',
    },
    {
        name: "a required flag that is not a boolean",
        directives: columns({
            attributes: { gap: { ...gap, required: "yes" } },
        }),
        error: '"directives.columns.attributes.gap.required" must be true or false',
    },
];

const brokenBlocksPage = `---
title: Broken blocks
description: A page whose blocks miss required attributes and use values the theme does not offer.
---

:::columns{gap="huge"}
:::column
No heading.
:::
:::

::badge[Broken]{href="nowhere" icon="/assets/missing-icon.webp" extra="kept"}

::badge[Gone]{href="/missing-page"}
`;

const annotatedBadge = {
    path: "directives/Badge.tsx",
    label: "Badge",
    description: "A short highlighted link.",
    body: "none",
    text: {
        label: "Badge text",
        description: "The words on the badge.",
        required: true,
    },
    attributes: {
        href: { type: "url", label: "Link", example: "/about" },
        icon: {
            type: "image",
            label: "Icon",
            alt: "iconAlt",
            example: "/assets/squares.svg",
        },
        iconAlt: { type: "text", label: "Icon description" },
        highlighted: { type: "boolean", label: "Highlighted", default: false },
    },
};

const textlessBadgesPage = `---
title: Textless badges
description: A page whose badges leave out the text the theme requires.
---

::badge{href="/about"}

::badge[ ]{href="/about"}

::badge[Fine]{href="/about"}
`;

const writeAnnotatedTheme = async (themeDir: string): Promise<void> => {
    await writeThemeDir(themeDir);
    const manifestPath = join(themeDir, "theme.json");
    const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (
        !isRecord(manifest) ||
        !isRecord(manifest.directives) ||
        !isRecord(manifest.settings) ||
        !isRecord(manifest.settings.tagline)
    ) {
        throw new Error(`${manifestPath} has no directives or tagline`);
    }
    await amendJsonFile(manifestPath, {
        directives: { ...manifest.directives, badge: annotatedBadge },
        settings: {
            ...manifest.settings,
            tagline: {
                ...manifest.settings.tagline,
                example: "Previewed tagline",
            },
        },
    });
};

const generatedNav = async (workDir: string): Promise<unknown> => {
    const source = await readFile(
        join(workDir, "src", "generated", "content.ts"),
        "utf8"
    );
    const declaration =
        /export const nav: NavItem\[\] = (\[[\s\S]*?\n\]);/.exec(source);
    if (declaration?.[1] === undefined) {
        throw new Error("The generated content module declares no nav");
    }
    return JSON.parse(declaration[1]);
};

const findingsOf = (stdout: string): string[] => {
    const report: unknown = JSON.parse(stdout);
    if (!isRecord(report) || !Array.isArray(report.findings)) {
        throw new Error("nef doctor printed no report");
    }
    return report.findings.flatMap((finding: unknown) =>
        isRecord(finding) &&
        typeof finding.file === "string" &&
        finding.file.endsWith("broken.md")
            ? [
                  `${String(finding.severity)} ${String(finding.rule)} ${finding.file}:${String(finding.line)}`,
              ]
            : []
    );
};

test.describe("directive schemas", () => {
    for (const { name, directives, error } of malformedDirectives) {
        test(`theme.json rejects ${name}`, async () => {
            const themeDir = join(
                await makeTempDir("directive-manifest"),
                "theme"
            );
            await writeThemeDir(themeDir);
            await amendJsonFile(join(themeDir, "theme.json"), { directives });

            await expect(loadThemeManifest(themeDir)).rejects.toThrow(
                `${join(themeDir, "theme.json")}: ${error}`
            );
        });
    }

    test("normalizes path entries and object entries to one schema shape", async () => {
        const manifest = await loadThemeManifest(testThemeDir);

        expect(manifest.directives).toEqual({
            gallery: "directives/Gallery.tsx",
            columns: "directives/Columns.tsx",
            column: "directives/Column.tsx",
            badge: "directives/Badge.tsx",
        });
        expect(manifest.directiveSchemas.gallery).toEqual({
            label: "gallery",
            description: null,
            body: "markdown",
            placeholder: null,
            text: null,
            attributes: {},
        });
        expect(manifest.directiveSchemas.column).toEqual({
            label: "Column",
            description: null,
            body: "markdown",
            placeholder: null,
            text: null,
            attributes: {
                heading: {
                    type: "text",
                    label: "Heading",
                    description: null,
                    required: true,
                    multiline: false,
                    default: null,
                    example: null,
                },
            },
        });
        expect(manifest.directiveSchemas.badge).toMatchObject({
            body: "none",
            attributes: {
                highlighted: { type: "boolean", default: false },
                href: { type: "url", default: null },
            },
        });
    });

    test("fills declared defaults, normalizes bare flags, passes undeclared attributes through, and records lines", async () => {
        const manifest = await loadThemeManifest(testThemeDir);
        const source = `---
title: Attributes
---

::::columns{.wide data-x="1"}
:::column{heading="One"}
Text
:::
::::

::badge[Go]{highlighted href="/about"}
`;

        const parsed = parseMarkdown(
            source,
            "attributes.md",
            manifest.directiveSchemas
        );

        expect(parsed.body[0]).toMatchObject({
            kind: "directive",
            name: "columns",
            attributes: { class: "wide", "data-x": "1", gap: "narrow" },
            children: [
                {
                    kind: "directive",
                    name: "column",
                    attributes: { heading: "One" },
                },
            ],
        });
        expect(parsed.body[1]).toMatchObject({
            kind: "directive",
            name: "badge",
            attributes: { highlighted: "true", href: "/about" },
            children: [{ kind: "text", value: "Go" }],
        });
        expect(parsed.directiveUses).toEqual([
            {
                name: "columns",
                attributes: { class: "wide", "data-x": "1" },
                line: 5,
            },
            { name: "column", attributes: { heading: "One" }, line: 6 },
            {
                name: "badge",
                attributes: { highlighted: "", href: "/about" },
                line: 11,
                hasText: true,
            },
        ]);
    });

    test("lengthens the outer fence when a block's body holds blocks of its own", () => {
        const schema = {
            label: "Columns",
            description: null,
            body: "markdown" as const,
            placeholder: null,
            text: null,
            attributes: {},
        };

        expect(
            directiveSource(
                "columns",
                schema,
                { gap: 'say "wide"' },
                ":::column\nLeft\n:::\n"
            )
        ).toBe(
            '::::columns{gap="say &quot;wide&quot;"}\n:::column\nLeft\n:::\n::::\n'
        );
        expect(
            directiveSource("badge", { ...schema, body: "none" }, {}, "ignored")
        ).toBe("::badge\n");
        expect(
            directiveSource(
                "badge",
                { ...schema, body: "none" },
                { href: "/about" },
                "ignored",
                "Read [more]"
            )
        ).toBe('::badge[Read \\[more\\]]{href="/about"}\n');
    });

    test("renders nested container blocks with their attributes", async () => {
        test.setTimeout(300_000);
        const siteDir = join(await makeTempDir("directives-build"), "site");
        await writeCustomizedSite(siteDir);

        const result = await runNef(["build", siteDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        const html = await readFile(
            join(siteDir, "dist", "blocks", "index.html"),
            "utf8"
        );
        expect(html).toContain(
            '<div data-directive="columns" data-gap="wide" class="grid grid-cols-2 gap-8"><section data-directive="column"><h2>Left</h2><p>The left column.</p></section><section data-directive="column"><h2>Right</h2><p>The right column.</p></section></div>'
        );
        expect(html).toContain(
            '<p data-directive="badge" data-highlighted="true" class="flex items-center gap-2"><a href="/about" class="text-link underline">Read about us</a></p>'
        );
        expect(html).toContain(
            '<div data-directive="columns" data-gap="narrow" class="grid grid-cols-2 gap-3"><section data-directive="column"><h2>Only</h2>'
        );
        expect(result.stderr).not.toContain("directives/");
        expect(
            existsSync(
                join(siteDir, ".nefantaris", "src", "theme", childThemeSidecar)
            )
        ).toBe(false);
    });

    test("nef doctor reports missing and invalid attributes with their line as advice", async () => {
        const siteDir = join(await makeTempDir("directives-doctor"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await writeFile(
            join(siteDir, "content", "pages", "broken.md"),
            brokenBlocksPage
        );

        const result = await runNef(["doctor", siteDir, "--json"]);
        const text = await runNef(["doctor", siteDir]);

        expect(findingsOf(result.stdout).sort()).toEqual([
            "advice directives/invalid-attribute content/pages/broken.md:12",
            "advice directives/invalid-attribute content/pages/broken.md:6",
            "advice directives/missing-attribute content/pages/broken.md:7",
            "error images/missing-file content/pages/broken.md:12",
            "error links/broken-link content/pages/broken.md:14",
        ]);
        expect(text.stdout).toContain(
            'content/pages/broken.md:6: The "columns" block\'s "gap" is "huge", which must be one of "narrow", "wide". [directives/invalid-attribute]'
        );
        expect(text.stdout).toContain(
            'content/pages/broken.md:7: The "column" block needs "heading" (Heading), which the theme requires. [directives/missing-attribute]'
        );
    });

    test("nef doctor advises on a leaf block missing the text its schema requires", async () => {
        const root = await makeTempDir("directives-text");
        const themeDir = join(root, "theme");
        const siteDir = join(root, "site");
        await writeAnnotatedTheme(themeDir);
        await writeTempSite(siteDir, { source: themeDir, version: "local" });
        await writeFile(
            join(siteDir, "content", "pages", "textless.md"),
            textlessBadgesPage
        );

        const result = await runNef(["doctor", siteDir, "--json"]);
        const text = await runNef(["doctor", siteDir]);

        const report: unknown = JSON.parse(result.stdout);
        const findings =
            isRecord(report) && Array.isArray(report.findings)
                ? report.findings.flatMap((finding: unknown) =>
                      isRecord(finding) &&
                      finding.rule === "directives/missing-text"
                          ? [
                                `${String(finding.severity)} ${String(finding.file)}:${String(finding.line)}`,
                            ]
                          : []
                  )
                : [];
        expect(findings).toEqual([
            "advice content/pages/textless.md:6",
            "advice content/pages/textless.md:8",
        ]);
        expect(text.stdout).toContain(
            'content/pages/textless.md:6: The "badge" block needs its text (Badge text), which the theme requires; write it in brackets, as in ::badge[…]. [directives/missing-text]'
        );
    });

    test("nef inspect reports inline text, alt pairs, and examples", async () => {
        const root = await makeTempDir("directives-inspect");
        const themeDir = join(root, "theme");
        const siteDir = join(root, "site");
        await writeAnnotatedTheme(themeDir);
        await writeTempSite(siteDir, { source: themeDir, version: "local" });

        const result = await runNef(["inspect", siteDir, "--json"]);

        expect(result.exitCode, result.stderr).toBe(0);
        const inspection: unknown = JSON.parse(result.stdout);
        expect(inspection).toHaveProperty("directiveSchemas.badge", {
            label: "Badge",
            description: "A short highlighted link.",
            body: "none",
            placeholder: null,
            text: {
                label: "Badge text",
                description: "The words on the badge.",
                required: true,
            },
            attributes: {
                href: {
                    type: "url",
                    label: "Link",
                    description: null,
                    required: false,
                    default: null,
                    example: "/about",
                },
                icon: {
                    type: "image",
                    label: "Icon",
                    description: null,
                    required: false,
                    alt: "iconAlt",
                    default: null,
                    example: "/assets/squares.svg",
                },
                iconAlt: {
                    type: "text",
                    label: "Icon description",
                    description: null,
                    required: false,
                    multiline: false,
                    default: null,
                    example: null,
                },
                highlighted: {
                    type: "boolean",
                    label: "Highlighted",
                    description: null,
                    required: false,
                    default: false,
                    example: null,
                },
            },
            plugin: null,
        });
        expect(inspection).toHaveProperty("directiveSchemas.column.text", null);
        expect(inspection).toHaveProperty(
            "settings.tagline.example",
            "Previewed tagline"
        );
        expect(inspection).toHaveProperty("settings.logo.example", null);
    });

    test("nef theme check previews blocks from examples, alt pairs, and inline text, grouped under Blocks", async () => {
        test.setTimeout(300_000);
        const themeDir = join(await makeTempDir("directives-preview"), "theme");
        await writeAnnotatedTheme(themeDir);

        const check = await runNef(["theme", "check", themeDir]);

        expect(check.exitCode, check.stderr).toBe(0);
        const fixtureDir = join(themeDir, ".nefantaris", "fixture");
        const pagesDir = join(fixtureDir, "content", "pages", "directives");
        expect(await readFile(join(pagesDir, "columns.md"), "utf8")).toContain(
            '::::columns\n:::column{heading="Left"}\nThe left column.\n:::\n\n:::column{heading="Right"}\nThe right column.\n:::\n::::\n'
        );
        expect(await readFile(join(pagesDir, "column.md"), "utf8")).toContain(
            ':::column{heading="Heading"}\n'
        );
        expect(await readFile(join(pagesDir, "badge.md"), "utf8")).toContain(
            '\n::badge[Badge text]{href="/about" icon="/assets/squares.svg" iconAlt="Icon description"}\n'
        );
        expect(
            await readFile(
                join(fixtureDir, "content", "pages", "directives.md"),
                "utf8"
            )
        ).toContain(
            "- [Badge](/directives/badge): A short highlighted link.\n- [Column](/directives/column)\n- [Columns](/directives/columns): Blocks of content side by side.\n"
        );
        const fixtureConfig: unknown = JSON.parse(
            await readFile(join(fixtureDir, "nefantaris.json"), "utf8")
        );
        expect(fixtureConfig).toHaveProperty("theme.settings", {
            tagline: "Previewed tagline",
        });
        const nav = await generatedNav(join(themeDir, ".nefantaris"));
        expect(nav).toContainEqual({
            label: "Blocks",
            href: "/directives",
            children: [
                { label: "Badge", href: "/directives/badge" },
                { label: "Column", href: "/directives/column" },
                { label: "Columns", href: "/directives/columns" },
            ],
        });
        expect(JSON.stringify(nav)).not.toContain('directive"');
        expect(
            Array.isArray(nav) &&
                nav.filter(
                    (item: unknown) =>
                        isRecord(item) &&
                        typeof item.href === "string" &&
                        item.href.startsWith("/directives/")
                )
        ).toEqual([]);
    });
});
