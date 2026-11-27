import { join } from "node:path";
import { absoluteSiteUrl } from "../siteUrl.js";
import { writeFileIfChanged } from "../writeIfChanged.js";

const sitemapPath = "/sitemap.xml";

export const robotsTxtFileName = "robots.txt";

const robotsTxt = (siteUrl: string | undefined): string => {
    const lines = ["User-agent: *", "Allow: /"];
    if (siteUrl !== undefined) {
        lines.push("", `Sitemap: ${absoluteSiteUrl(siteUrl, sitemapPath)}`);
    }
    return `${lines.join("\n")}\n`;
};

export const writeRobotsTxt = async (
    nefantarisDir: string,
    siteUrl: string | undefined
): Promise<void> => {
    await writeFileIfChanged(
        join(nefantarisDir, "public", robotsTxtFileName),
        robotsTxt(siteUrl)
    );
};
