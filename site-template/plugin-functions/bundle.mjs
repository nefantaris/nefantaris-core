import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build } from "vite";

const workerExternals = [/^node:/, /^cloudflare:/];
const stagedFileName = "route.js";

const bundleTo = (route, stagingDir, aliases) =>
    build({
        configFile: false,
        root: route.root,
        envDir: false,
        publicDir: false,
        logLevel: "warn",
        resolve: { alias: aliases },
        ssr: { target: "webworker", noExternal: true },
        build: {
            ssr: route.entry,
            outDir: stagingDir,
            emptyOutDir: false,
            copyPublicDir: false,
            minify: false,
            target: "es2022",
            rolldownOptions: {
                cwd: route.root,
                external: workerExternals,
                output: { entryFileNames: stagedFileName },
            },
        },
    });

const bundleRoute = async (route, outDir, aliases) => {
    const stagingDir = await mkdtemp(join(tmpdir(), "nefantaris-function-"));
    try {
        await bundleTo(route, stagingDir, aliases);
        const target = join(outDir, ...route.output.split("/"));
        await mkdir(dirname(target), { recursive: true });
        await copyFile(join(stagingDir, stagedFileName), target);
    } finally {
        await rm(stagingDir, { recursive: true, force: true });
    }
};

const bundleFunctions = async ({ outDir, aliases, routes }) => {
    for (const route of routes) {
        await bundleRoute(route, outDir, aliases);
    }
};

try {
    await bundleFunctions(JSON.parse(process.argv[2]));
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}
