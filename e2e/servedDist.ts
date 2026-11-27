import type { Page } from "@playwright/test";
import { existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

export const servedOrigin = "http://nefantaris-site.test";

const resolveDistFile = (
    distDir: string,
    pathname: string
): string | undefined => {
    const relativePath = normalize(decodeURIComponent(pathname)).replace(
        /^(\.\.[/\\])+/,
        ""
    );
    const direct = join(distDir, relativePath);
    if (existsSync(direct) && statSync(direct).isFile()) {
        return direct;
    }
    const directoryIndex = join(direct, "index.html");
    return existsSync(directoryIndex) ? directoryIndex : undefined;
};

export const serveDist = async (page: Page, distDir: string): Promise<void> => {
    await page.route(`${servedOrigin}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        const filePath =
            resolveDistFile(distDir, pathname) ?? join(distDir, "404.html");
        return route.fulfill({ path: filePath });
    });
};

export const customProperty = (page: Page, name: string): Promise<string> =>
    page.evaluate(
        (property) =>
            getComputedStyle(document.documentElement)
                .getPropertyValue(property)
                .trim(),
        name
    );
