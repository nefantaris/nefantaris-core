import { resolve } from "node:path";
import {
    checkSite,
    configFileName,
    doctorReport,
    formatReport,
    parseFailureFinding,
    type DoctorReport,
} from "../check/index.js";
import { parseSiteContent, type SiteContent } from "../content/index.js";
import { publishedContent } from "../content/types.js";
import { loadSitePlugins, type LoadedSitePlugins } from "./prepareSite.js";

const contentDirName = "content";

const doctorSite = async (siteDir: string): Promise<DoctorReport> => {
    let loaded: LoadedSitePlugins;
    try {
        loaded = await loadSitePlugins(siteDir);
    } catch (error) {
        return doctorReport([
            parseFailureFinding(error, siteDir, { file: configFileName }),
        ]);
    }
    let content: SiteContent;
    try {
        content = await parseSiteContent(
            siteDir,
            loaded.config,
            loaded.manifest,
            publishedContent,
            loaded.blocks.schemas
        );
    } catch (error) {
        return doctorReport([
            parseFailureFinding(error, siteDir, { file: contentDirName }),
        ]);
    }
    return checkSite({
        siteDir,
        ...loaded,
        plugins: loaded.plugins.plugins,
        content,
    });
};

export const runDoctor = async (
    siteDirArg: string,
    isJson: boolean
): Promise<void> => {
    const report = await doctorSite(resolve(process.cwd(), siteDirArg));
    console.log(
        isJson ? JSON.stringify(report, null, 4) : formatReport(report)
    );
    if (report.errors > 0) {
        process.exitCode = 1;
    }
};
