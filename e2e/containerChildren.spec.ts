import { expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../src/narrow.js";
import { collectPageProblems } from "./collectPageProblems";
import { runNef } from "./commands";
import { servedOrigin, serveDist } from "./servedDist";
import {
    amendJsonFile,
    makeTempDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const childKindSource = `import type { DirectiveProps } from "nefantaris";
import { isValidElement, type ReactNode } from "react";

export const childKind = (child: ReactNode): string => {
    if (typeof child === "string") {
        return "text";
    }
    if (!isValidElement<DirectiveProps>(child)) {
        return "other";
    }
    return typeof child.type === "string"
        ? child.type
        : \`directive:\${child.props.directive}\`;
};
`;

const tabsSource = `import type { DirectiveProps } from "nefantaris";
import {
    Children,
    isValidElement,
    useState,
    type ReactElement,
    type ReactNode,
} from "react";
import { childKind } from "../components/childKind";

type TabElement = ReactElement<DirectiveProps>;

const isTab = (child: ReactNode): child is TabElement =>
    isValidElement<DirectiveProps>(child) && child.props.directive === "tab";

const Tabs = ({ children }: DirectiveProps) => {
    const [selected, setSelected] = useState(0);
    const blocks = Children.toArray(children);
    const tabs = blocks.filter(isTab);
    return (
        <div
            data-directive="tabs"
            data-child-kinds={blocks.map(childKind).join(" ")}
            data-is-array={String(Array.isArray(children))}
        >
            <div role="tablist">
                {tabs.map((tab, index) => (
                    <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={index === selected}
                        onClick={() => {
                            setSelected(index);
                        }}
                    >
                        {tab.props.attributes.label}
                    </button>
                ))}
            </div>
            {tabs.map((tab, index) => (
                <div key={tab.key} role="tabpanel" hidden={index !== selected}>
                    {tab.props.children}
                </div>
            ))}
        </div>
    );
};

export default Tabs;
`;

const tabSource = `import type { DirectiveProps } from "nefantaris";

const Tab = ({ attributes, children }: DirectiveProps) => (
    <section data-directive="tab">
        <h2>{attributes.label}</h2>
        {children}
    </section>
);

export default Tab;
`;

const probeSource = `import type { DirectiveProps } from "nefantaris";
import { Children } from "react";
import { childKind } from "../components/childKind";

const Probe = ({ directive, children }: DirectiveProps) => (
    <p
        data-directive={directive}
        data-child-kinds={Children.toArray(children).map(childKind).join(" ")}
        data-is-array={String(Array.isArray(children))}
    >
        {children}
    </p>
);

export default Probe;
`;

const tabsPage = `---
title: Tabs
description: A page whose tabs block finds its tab children by name.
---

::::tabs
Pick the platform you install on.

:::tab{label="macOS"}
Install it with Homebrew.
:::

:::tab{label="Windows"}
Install it with winget.
:::
::::

::probe[Some *emphasised* text]
`;

const writeTabsTheme = async (themeDir: string): Promise<void> => {
    await writeThemeDir(themeDir);
    await mkdir(join(themeDir, "components"), { recursive: true });
    await writeFile(
        join(themeDir, "components", "childKind.ts"),
        childKindSource
    );
    await writeFile(join(themeDir, "directives", "Tabs.tsx"), tabsSource);
    await writeFile(join(themeDir, "directives", "Tab.tsx"), tabSource);
    await writeFile(join(themeDir, "directives", "Probe.tsx"), probeSource);
    const manifestPath = join(themeDir, "theme.json");
    const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!isRecord(manifest) || !isRecord(manifest.directives)) {
        throw new Error(`${manifestPath} has no directives`);
    }
    await amendJsonFile(manifestPath, {
        directives: {
            ...manifest.directives,
            tabs: { path: "directives/Tabs.tsx", label: "Tabs" },
            tab: {
                path: "directives/Tab.tsx",
                label: "Tab",
                attributes: {
                    label: { type: "text", label: "Tab name", required: true },
                },
            },
            probe: {
                path: "directives/Probe.tsx",
                body: "none",
                text: { label: "Probe text" },
            },
        },
    });
};

test.describe("container children", () => {
    test("a container receives its blocks as a flat array and finds nested blocks by their directive name", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const root = await makeTempDir("container-children");
        const themeDir = join(root, "theme");
        const siteDir = join(root, "site");
        await writeTabsTheme(themeDir);
        await writeTempSite(siteDir, { source: themeDir, version: "local" });
        await writeFile(join(siteDir, "content", "pages", "tabs.md"), tabsPage);

        const check = await runNef(["theme", "check", themeDir]);
        const result = await runNef(["build", siteDir]);

        expect(check.exitCode, `${check.stdout}${check.stderr}`).toBe(0);
        expect(result.exitCode, result.stderr).toBe(0);
        const html = await readFile(
            join(siteDir, "dist", "tabs", "index.html"),
            "utf8"
        );
        expect(html).toContain(
            '<div data-directive="tabs" data-child-kinds="p directive:tab directive:tab" data-is-array="true">'
        );
        expect(html).toContain(
            '<p data-directive="probe" data-child-kinds="text em text" data-is-array="true">Some <em>emphasised</em> text</p>'
        );

        const problems = collectPageProblems(page);
        await serveDist(page, join(siteDir, "dist"));
        await page.goto(`${servedOrigin}/tabs`);
        await waitForHydration(page);
        const tabs = page.getByRole("tab");
        await expect(tabs).toHaveText(["macOS", "Windows"]);
        await expect(page.getByRole("tabpanel")).toHaveText(
            "Install it with Homebrew."
        );

        await page.getByRole("tab", { name: "Windows" }).click();

        await expect(
            page.getByRole("tab", { name: "Windows" })
        ).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("tabpanel")).toHaveText(
            "Install it with winget."
        );
        expect(problems).toEqual({ consoleErrors: [], failedRequests: [] });
    });
});
