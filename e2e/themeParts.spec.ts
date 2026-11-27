import { expect } from "@playwright/test";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../src/narrow.js";
import { loadThemeManifest } from "../src/themes/manifest.js";
import { runNef } from "./commands";
import {
    amendJsonFile,
    makeTempDir,
    testThemeDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";

const declaredParts = {
    "site-header": { label: "Header" },
    "site-name": { label: "Site name" },
    nav: { label: "Navigation" },
    main: { label: "Main area" },
    content: {
        label: "Page content",
        description: "The rendered markdown of every page and post.",
    },
    "post-header": { label: "Post header" },
    "post-list": { label: "Post list" },
    "site-footer": { label: "Footer" },
};

const testThemeParts = {
    "site-header": { label: "Header", description: null },
    "site-name": { label: "Site name", description: null },
    nav: { label: "Navigation", description: null },
    main: { label: "Main area", description: null },
    content: {
        label: "Page content",
        description: "The rendered markdown of every page and post.",
    },
    "post-header": { label: "Post header", description: null },
    "post-list": { label: "Post list", description: null },
    "site-footer": { label: "Footer", description: null },
};

const malformedParts: { name: string; parts: unknown; error: string }[] = [
    {
        name: "parts that are not an object",
        parts: ["site-header"],
        error: '"parts" must be an object',
    },
    {
        name: "a part name with capitals",
        parts: { SiteHeader: { label: "Header" } },
        error: '"parts.SiteHeader" must start with a lowercase letter and use only lowercase letters, digits, and hyphens',
    },
    {
        name: "a part that is a string",
        parts: { hero: "Hero" },
        error: '"parts.hero" must be an object with a "label"',
    },
    {
        name: "a part without a label",
        parts: { hero: { description: "The lead section." } },
        error: '"parts.hero.label" must be a non-empty string',
    },
    {
        name: "an empty description",
        parts: { hero: { label: "Hero", description: "" } },
        error: '"parts.hero.description" must be a non-empty string',
    },
    {
        name: "an unknown key",
        parts: { hero: { label: "Hero", selector: ".hero" } },
        error: '"parts.hero.selector" is not a recognised key',
    },
];

const siteStylesheet = `[data-part="content"] h2 {
    color: var(--color-link);
}

/* [data-part="ghost"] is commented out */

[data-part='hero'] h1,
[data-part=nav] a {
    text-decoration: none;
}
`;

const bylineTemplate = `import type { TemplateProps } from "nefantaris";

const PageTemplate = ({ meta, children }: TemplateProps) => (
    <article>
        <h1 data-part="byline">{meta.title}</h1>
        <div data-part="content">{children}</div>
    </article>
);

export default PageTemplate;
`;

const unlayeredOverrides = `
:root {
    --color-link: #111111;
}

@layer base {
    :root {
        --color-ink: #222222;
    }
}

@media print {
    :root {
        --color-ink: #000000;
    }
}
`;

const findingsIn = (stdout: string, rulePrefix: string): string[] => {
    const report: unknown = JSON.parse(stdout);
    if (!isRecord(report) || !Array.isArray(report.findings)) {
        throw new Error("nef doctor printed no report");
    }
    return report.findings.flatMap((finding: unknown) =>
        isRecord(finding) &&
        typeof finding.rule === "string" &&
        finding.rule.startsWith(rulePrefix)
            ? [
                  `${String(finding.severity)} ${finding.rule} ${String(finding.file)}:${String(finding.line)}`,
              ]
            : []
    );
};

test.describe("theme parts", () => {
    for (const { name, parts, error } of malformedParts) {
        test(`theme.json rejects ${name}`, async () => {
            const themeDir = join(await makeTempDir("parts-manifest"), "theme");
            await writeThemeDir(themeDir);
            await amendJsonFile(join(themeDir, "theme.json"), { parts });

            await expect(loadThemeManifest(themeDir)).rejects.toThrow(
                `${join(themeDir, "theme.json")}: ${error}`
            );
        });
    }

    test("normalizes parts and reports them through nef inspect", async () => {
        const manifest = await loadThemeManifest(testThemeDir);
        const siteDir = join(await makeTempDir("parts-inspect"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });

        const result = await runNef(["inspect", siteDir, "--json"]);

        expect(manifest.parts).toEqual(testThemeParts);
        expect(result.exitCode, result.stderr).toBe(0);
        const inspection: unknown = JSON.parse(result.stdout);
        expect(inspection).toHaveProperty("parts", testThemeParts);
        expect(
            Object.keys(isRecord(inspection) ? (inspection.parts ?? {}) : {})
        ).toEqual(Object.keys(testThemeParts));
    });

    test("a theme without parts declares none", async () => {
        const themeDir = join(await makeTempDir("parts-none"), "theme");
        await writeThemeDir(themeDir);
        const manifestPath = join(themeDir, "theme.json");
        const manifest: unknown = JSON.parse(
            await readFile(manifestPath, "utf8")
        );
        if (!isRecord(manifest)) {
            throw new Error(`${manifestPath} is not an object`);
        }
        const { parts: _parts, ...withoutParts } = manifest;
        await writeFile(manifestPath, JSON.stringify(withoutParts));

        expect((await loadThemeManifest(themeDir)).parts).toEqual({});
    });

    test("nef doctor advises on custom.css rules that target parts the theme does not declare", async () => {
        const siteDir = join(await makeTempDir("parts-doctor"), "site");
        await writeTempSite(siteDir, {
            source: testThemeDir,
            version: "local",
        });
        await writeFile(join(siteDir, "custom.css"), siteStylesheet);

        const result = await runNef(["doctor", siteDir, "--json"]);
        const text = await runNef(["doctor", siteDir]);

        expect(findingsIn(result.stdout, "styles/")).toEqual([
            "advice styles/unknown-part custom.css:7",
        ]);
        expect(text.stdout).toContain(
            'custom.css:7: [data-part="hero"] is not a part theme "nefantaris-test-theme" declares'
        );
        expect(text.stdout).toContain("Custom CSS");
    });

    test("nef theme check advises on parts, unlayered setting properties, default drift, and missing semantic colours without failing", async () => {
        test.setTimeout(300_000);
        const themeDir = join(await makeTempDir("parts-check"), "theme");
        await writeThemeDir(themeDir);
        const manifestPath = join(themeDir, "theme.json");
        await amendJsonFile(manifestPath, {
            parts: { ...declaredParts, hero: { label: "Hero" } },
        });
        await writeFile(
            join(themeDir, "templates", "PageTemplate.tsx"),
            bylineTemplate
        );
        const stylesheetPath = join(themeDir, "theme.css");
        const stylesheet = await readFile(stylesheetPath, "utf8");
        await writeFile(
            stylesheetPath,
            stylesheet.replaceAll(
                /^ {4}--color-brand-(?:on)?[dD]anger:.*\n/gm,
                ""
            )
        );
        await appendFile(stylesheetPath, unlayeredOverrides);

        const result = await runNef(["theme", "check", themeDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stderr).toContain("Advice (the check is unaffected):");
        expect(result.stderr).toContain(
            'theme.json: "parts.hero" is declared, but no source file marks an element with data-part="hero" [parts/unmarked]'
        );
        expect(result.stderr).toContain(
            'templates/PageTemplate.tsx: data-part="byline" is not declared in theme.json "parts"'
        );
        expect(result.stderr).toContain("[parts/undeclared]");
        expect(result.stderr).toContain(
            "theme.css: the semantic colours brand-danger, brand-onDanger are missing; plugins with UI style themselves with them, so declare --color-brand-danger, --color-brand-onDanger in @theme or @theme inline [colors/missing-semantic]"
        );
        expect(result.stderr).toContain(
            'theme.css:21: --color-link is set outside any cascade layer, so it beats the site\'s "linkColor" setting'
        );
        expect(result.stderr).toContain("[settings/unlayered-property]");
        expect(result.stderr).not.toContain("--color-ink is set");
        expect(result.stderr).toContain(
            'theme.css:26: --color-ink is #222222 here, but "settings.inkColor" in theme.json defaults to #171717 for light mode; core writes the setting\'s value over this one, so keep the two in step [settings/default-drift]'
        );
        expect(result.stderr).not.toContain("--color-link is #111111");
        expect(result.stderr).not.toContain("--color-ink is #000000");
        expect(result.stdout).toContain("passes nef theme check");
    });
});
