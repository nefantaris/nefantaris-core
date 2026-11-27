import { expect } from "@playwright/test";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { runNef } from "./commands";
import { servedOrigin, serveDist } from "./servedDist";
import { makeTempDir, writeTempSite, writeThemeDir } from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const themeFocusRule = `
@layer base {
    :focus-visible {
        outline-color: #b91c1c;
    }
}
`;

test.describe("site template base styles", () => {
    test("a theme's plain :focus-visible rule beats the template's focus ring", async ({
        page,
    }) => {
        test.setTimeout(300_000);
        const root = await makeTempDir("template-focus");
        const themeDir = join(root, "theme");
        const siteDir = join(root, "site");
        await writeThemeDir(themeDir);
        await appendFile(join(themeDir, "theme.css"), themeFocusRule);
        await writeTempSite(siteDir, { source: themeDir, version: "local" });

        const result = await runNef(["build", siteDir]);

        expect(result.exitCode, result.stderr).toBe(0);
        await serveDist(page, join(siteDir, "dist"));
        await page.goto(`${servedOrigin}/`);
        await waitForHydration(page);
        await page.keyboard.press("Tab");

        const outline = await page.evaluate(() => {
            const style = getComputedStyle(
                document.activeElement ?? document.body
            );
            return {
                color: style.outlineColor,
                style: style.outlineStyle,
                width: style.outlineWidth,
            };
        });
        expect(outline).toEqual({
            color: "rgb(185, 28, 28)",
            style: "solid",
            width: "2px",
        });
    });
});
