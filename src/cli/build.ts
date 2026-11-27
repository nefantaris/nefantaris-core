import { join } from "node:path";
import { checkSite, formatReport } from "../check/index.js";
import { writeSiteFunctions } from "../functions/site.js";
import { runCommand } from "../run.js";
import { prepareSite } from "./prepareSite.js";

const siteBuildScript = join("scripts", "build.mjs");

export const runBuild = async (siteDirArg: string): Promise<void> => {
    const site = await prepareSite(siteDirArg);
    const { siteDir, nefantarisDir, plugins, functions } = site;
    await runCommand(
        process.execPath,
        [siteBuildScript, join(siteDir, "dist")],
        nefantarisDir
    );
    await writeSiteFunctions(
        siteDir,
        nefantarisDir,
        functions,
        plugins.aliases
    );
    const report = await checkSite({ ...site, plugins: plugins.plugins });
    if (report.findings.length > 0) {
        console.warn(
            `\nWarnings from nef doctor (the build is unaffected):\n\n${formatReport(report)}`
        );
    }
};
