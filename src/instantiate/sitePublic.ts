import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { listFiles } from "../listFiles.js";
import { NefantarisError } from "../NefantarisError.js";
import { copyFileIfChanged, writeFileIfChanged } from "../writeIfChanged.js";

type Favicon = {
    fileName: string;
    type: string;
};

const unpublishedEntries = new Set(["README.md", ".gitkeep", ".DS_Store"]);

const templateFavicon: Favicon = {
    fileName: "favicon.svg",
    type: "image/svg+xml",
};

const faviconCandidates: Favicon[] = [
    templateFavicon,
    { fileName: "favicon.png", type: "image/png" },
    { fileName: "favicon.webp", type: "image/webp" },
    { fileName: "favicon.ico", type: "image/x-icon" },
];

const iconLinkPattern = /<link rel="icon"[^>]*>/;

export const sitePublicDir = (siteDir: string): string =>
    join(siteDir, "public");

const publicAssetsEntry = "assets";
const publicIndexEntry = "index.html";

export const reservedPublicEntries = [publicAssetsEntry, publicIndexEntry];

export const isPublished = (source: string): boolean =>
    !unpublishedEntries.has(basename(source));

const iconLink = ({ fileName, type }: Favicon): string =>
    `<link rel="icon" type="${type}" href="/${fileName}" />`;

const rejectReservedEntries = (siteDir: string, publicDir: string): void => {
    const publicAssetsPath = join(publicDir, publicAssetsEntry);
    if (existsSync(publicAssetsPath)) {
        const assetsDir = join(siteDir, "assets");
        throw new NefantarisError(
            [
                `${publicAssetsPath} is reserved.`,
                `Files served at /assets/ belong in ${assetsDir}.`,
            ].join(" ")
        );
    }
    const publicIndexPath = join(publicDir, publicIndexEntry);
    if (existsSync(publicIndexPath)) {
        const homePageSource = join(siteDir, "content", "pages", "index.md");
        throw new NefantarisError(
            [
                `${publicIndexPath} would replace the generated home page,`,
                `which comes from ${homePageSource}.`,
            ].join(" ")
        );
    }
};

export const copySitePublic = async (
    siteDir: string,
    nefantarisDir: string
): Promise<void> => {
    const publicDir = sitePublicDir(siteDir);
    if (!existsSync(publicDir)) {
        return;
    }
    rejectReservedEntries(siteDir, publicDir);
    for (const path of await sitePublishedFiles(siteDir)) {
        await copyFileIfChanged(
            join(publicDir, path),
            join(nefantarisDir, "public", path)
        );
    }
};

const siteFavicon = (siteDir: string): Favicon | undefined =>
    faviconCandidates.find(({ fileName }) =>
        existsSync(join(sitePublicDir(siteDir), fileName))
    );

export const siteFaviconFileName = (siteDir: string): string | null =>
    siteFavicon(siteDir)?.fileName ?? null;

export const writeSiteFavicon = async (
    siteDir: string,
    nefantarisDir: string
): Promise<void> => {
    const favicon = siteFavicon(siteDir) ?? templateFavicon;
    const indexHtmlPath = join(nefantarisDir, "index.html");
    const html = await readFile(indexHtmlPath, "utf8");
    if (!iconLinkPattern.test(html)) {
        throw new NefantarisError(
            [
                `${indexHtmlPath} has no <link rel="icon">`,
                `to point at /${favicon.fileName}`,
            ].join(" ")
        );
    }
    await writeFileIfChanged(
        indexHtmlPath,
        html.replace(iconLinkPattern, iconLink(favicon))
    );
};

export const isServedPath = (path: string): boolean =>
    path.split("/").every((segment) => isPublished(segment));

export const sitePublishedFiles = async (siteDir: string): Promise<string[]> =>
    (await listFiles(sitePublicDir(siteDir))).filter(isServedPath);

export const restoreTemplatePublicFile = async (
    templateDir: string,
    nefantarisDir: string,
    path: string
): Promise<void> => {
    const templateFile = join(templateDir, "public", path);
    const target = join(nefantarisDir, "public", path);
    if (existsSync(templateFile)) {
        await copyFileIfChanged(templateFile, target);
        return;
    }
    await rm(target, { force: true });
};
