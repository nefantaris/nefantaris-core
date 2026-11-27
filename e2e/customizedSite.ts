import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { amendJsonFile, testThemeDir, writeTempSite } from "./tempSite";

export const customSettings = {
    inkColor: "#222222",
    linkColor: { light: "#0f766e", dark: "#5eead4" },
    font: "serif",
    width: "wide",
    showRouteList: false,
    tagline: "Made by hand",
    logo: "/assets/squares.svg",
};

export const customStylesheet = `:root {
    --color-ink: #334155;
}

.custom-note {
    @apply underline;
}
`;

export const blocksPage = `---
title: Blocks
description: A page that nests columns inside columns and sets block attributes.
---

::::columns{gap="wide"}
:::column{heading="Left"}
The left column.
:::

:::column{heading="Right"}
The right column.
:::
::::

::badge[Read about us]{href="/about" highlighted}

:::columns
:::column{heading="Only"}
Defaults fill the gap.
:::
:::
`;

export const childThemeFile = "components/Note.tsx";
export const childThemeSidecar = ".nefantaris-overrides.json";

export const writeCustomizedSite = async (siteDir: string): Promise<void> => {
    await writeTempSite(siteDir, { source: testThemeDir, version: "local" });
    await amendJsonFile(join(siteDir, "nefantaris.json"), {
        theme: {
            source: testThemeDir,
            version: "local",
            settings: customSettings,
        },
    });
    await writeFile(join(siteDir, "custom.css"), customStylesheet);
    await writeFile(join(siteDir, "content", "pages", "blocks.md"), blocksPage);
    const childThemeDir = join(siteDir, "child-theme");
    await mkdir(join(childThemeDir, "components"), { recursive: true });
    await writeFile(
        join(childThemeDir, childThemeFile),
        'export const note = "child";\n'
    );
    await writeFile(
        join(childThemeDir, childThemeSidecar),
        '{ "components/Note.tsx": "added" }\n'
    );
};
