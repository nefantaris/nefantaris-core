import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseSiteContent } from "../content/index.js";
import { publishedContent } from "../content/types.js";
import { bundleFunctions, siteFunctionsDirName } from "../functions/site.js";
import { ejectSite } from "../instantiate/eject.js";
import { ensureSiteGitignore } from "../instantiate/index.js";
import { NefantarisError } from "../NefantarisError.js";
import { templateDir } from "../paths.js";
import { packageNameFrom } from "./packageName.js";
import { loadSitePlugins, prepareSite } from "./prepareSite.js";

const defaultEjectDirName = "ejected";

const ejectFunctions = async (
    siteDir: string,
    outDir: string
): Promise<void> => {
    const { nefantarisDir, functions, plugins } = await prepareSite(siteDir);
    await bundleFunctions(
        nefantarisDir,
        functions,
        plugins.aliases,
        join(outDir, siteFunctionsDirName)
    );
};

export const runEject = async (
    siteDirArg: string,
    outDirArg?: string
): Promise<void> => {
    const siteDir = resolve(process.cwd(), siteDirArg);
    const isDefaultOutDir = outDirArg === undefined;
    const outDir =
        outDirArg === undefined
            ? join(siteDir, defaultEjectDirName)
            : resolve(process.cwd(), outDirArg);
    if (existsSync(outDir) && readdirSync(outDir).length > 0) {
        throw new NefantarisError(`${outDir} already exists and is not empty`);
    }
    const { config, manifest, plugins, blocks, functions } =
        await loadSitePlugins(siteDir);
    const content = await parseSiteContent(
        siteDir,
        config,
        manifest,
        publishedContent,
        blocks.schemas
    );
    await ejectSite({
        siteDir,
        outDir,
        templateDir,
        packageName: packageNameFrom(config.name),
        config,
        manifest,
        content,
        plugins,
        blocks,
    });
    if (functions.length > 0) {
        await ejectFunctions(siteDir, outDir);
    }
    if (isDefaultOutDir) {
        await ensureSiteGitignore(siteDir, [`${defaultEjectDirName}/`]);
    }
    console.log(`Ejected "${config.name}" to ${outDir}`);
    console.log(
        'Run "npm install" and then "npm run build" inside it — it no longer needs Nefantaris.'
    );
};
