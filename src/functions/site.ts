import { existsSync } from "node:fs";
import {
    mkdir,
    readdir,
    readFile,
    rm,
    rmdir,
    writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { NefantarisError } from "../NefantarisError.js";
import type { PluginManifest } from "../plugins/manifest.js";
import { runCommand } from "../run.js";
import {
    assertDistinctRoutes,
    collectFunctionRoutes,
    sortedRoutes,
    type FunctionRoute,
} from "./routes.js";

export const siteFunctionsDirName = "functions";
export const devVarsFileName = ".dev.vars";
export const pluginFunctionsDirName = "plugin-functions";

const recordFileName = ".gitignore";
const recordHeader = `/${recordFileName}`;
const bundleScript = join(pluginFunctionsDirName, "bundle.mjs");

type BundledRoute = { entry: string; output: string; root: string };

export const siteFunctionsDir = (siteDir: string): string =>
    join(siteDir, siteFunctionsDirName);

const recordPath = (siteDir: string): string =>
    join(siteFunctionsDir(siteDir), recordFileName);

const recordedOutputs = async (
    siteDir: string
): Promise<string[] | undefined> => {
    const path = recordPath(siteDir);
    if (!existsSync(path)) {
        return [];
    }
    const lines = (await readFile(path, "utf8"))
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
    return lines[0] === recordHeader
        ? lines.slice(1).map((line) => line.replace(/^\//, ""))
        : undefined;
};

const generatedOutputs = async (siteDir: string): Promise<string[]> => {
    const outputs = await recordedOutputs(siteDir);
    if (outputs === undefined) {
        throw new NefantarisError(
            `${recordPath(siteDir)} is the site's own — Nefantaris lists the function routes it generates there, so move its rules into the site's root .gitignore`
        );
    }
    return outputs;
};

export const pluginsProvideFunctions = (plugins: PluginManifest[]): boolean =>
    plugins.some((plugin) => plugin.functionRoutes.length > 0);

export const pluginFunctionRoutes = async (
    siteDir: string,
    plugins: PluginManifest[]
): Promise<FunctionRoute[]> => {
    const routes = plugins.flatMap((plugin) => plugin.functionRoutes);
    if (routes.length === 0) {
        return [];
    }
    const siteRoutes = await collectFunctionRoutes(
        {
            owner: null,
            rootDir: siteDir,
            functionsDir: siteFunctionsDir(siteDir),
        },
        new Set(await generatedOutputs(siteDir))
    );
    assertDistinctRoutes([...siteRoutes, ...routes]);
    return sortedRoutes(routes);
};

const pruneEmptyParents = async (
    rootDir: string,
    file: string
): Promise<void> => {
    let dir = dirname(file);
    while (dir.startsWith(rootDir) && dir !== rootDir) {
        if (existsSync(dir)) {
            if ((await readdir(dir)).length > 0) {
                return;
            }
            await rmdir(dir);
        }
        dir = dirname(dir);
    }
};

export const bundleFunctions = async (
    projectDir: string,
    routes: FunctionRoute[],
    aliases: Record<string, string>,
    outDir: string
): Promise<void> => {
    const bundled: BundledRoute[] = routes.map((route) => ({
        entry: route.file,
        output: route.output,
        root: route.rootDir,
    }));
    await runCommand(
        process.execPath,
        [bundleScript, JSON.stringify({ outDir, aliases, routes: bundled })],
        projectDir
    );
};

const removeStaleOutputs = async (
    siteDir: string,
    outputs: string[]
): Promise<void> => {
    const dir = siteFunctionsDir(siteDir);
    const recorded = (await recordedOutputs(siteDir)) ?? [];
    for (const stale of recorded.filter(
        (output) => !outputs.includes(output)
    )) {
        const file = join(dir, ...stale.split("/"));
        await rm(file, { force: true });
        await pruneEmptyParents(dir, file);
    }
};

const removeRecord = async (siteDir: string): Promise<void> => {
    if ((await recordedOutputs(siteDir)) === undefined) {
        return;
    }
    const dir = siteFunctionsDir(siteDir);
    await rm(recordPath(siteDir), { force: true });
    if (existsSync(dir) && (await readdir(dir)).length === 0) {
        await rmdir(dir);
    }
};

export const writeSiteFunctions = async (
    siteDir: string,
    projectDir: string,
    routes: FunctionRoute[],
    aliases: Record<string, string>
): Promise<void> => {
    const outputs = routes.map((route) => route.output).sort();
    await removeStaleOutputs(siteDir, outputs);
    if (routes.length === 0) {
        await removeRecord(siteDir);
        return;
    }
    await mkdir(siteFunctionsDir(siteDir), { recursive: true });
    await writeFile(
        recordPath(siteDir),
        `${[recordHeader, ...outputs.map((output) => `/${output}`)].join("\n")}\n`
    );
    await bundleFunctions(
        projectDir,
        routes,
        aliases,
        siteFunctionsDir(siteDir)
    );
    console.log(
        `Bundled ${String(routes.length)} plugin function route${routes.length === 1 ? "" : "s"} into ${siteFunctionsDir(siteDir)}`
    );
};
