import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { FunctionRoute, RouteSegment } from "../functions/routes.js";
import { writeFileIfChanged } from "../writeIfChanged.js";

export type DevLive = {
    aliases: Record<string, string>;
    functions: FunctionRoute[];
    devVars: string;
};

type LiveFunction = { file: string; root: string; segments: RouteSegment[] };

export const devConfigFileName = "vite.dev.config.ts";

const liveFileName = ".dev-live.json";
const reportFileName = ".dev-instance";
const pollInterval = 100;

const devConfigSource = `import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite";
import { pluginFunctions } from "./plugin-functions/serve.mjs";
import baseConfig from "./vite.config.ts";

const liveFile = fileURLToPath(new URL("./${liveFileName}", import.meta.url));
const reportFile = fileURLToPath(new URL("./${reportFileName}", import.meta.url));
const liveDir = realpathSync(dirname(liveFile));

const readLive = () => {
    const live = JSON.parse(readFileSync(liveFile, "utf8"));
    return {
        instance: String(live.instance),
        aliases: live.aliases ?? {},
        functions: live.functions ?? [],
        devVars: String(live.devVars),
    };
};

let live = readLive();

const isLiveFile = (file) =>
    basename(file) === basename(liveFile) &&
    realpathSync(dirname(file)) === liveDir;

const aliasTarget = (source) => {
    for (const [name, dir] of Object.entries(live.aliases)) {
        if (source === name) {
            return dir;
        }
        if (source.startsWith(\`\${name}/\`)) {
            return \`\${dir}\${source.slice(name.length)}\`;
        }
    }
    return undefined;
};

export default mergeConfig(baseConfig, {
    plugins: [
        {
            name: "nefantaris-dev-live",
            enforce: "pre",
            resolveId(source, importer, options) {
                const target = aliasTarget(source);
                return target === undefined
                    ? null
                    : this.resolve(target, importer, { ...options, skipSelf: true });
            },
            configureServer(server) {
                const report = () => {
                    writeFileSync(reportFile, live.instance);
                };
                const watchFunctionRoots = () => {
                    server.watcher.add(live.functions.map((route) => route.root));
                };
                const reload = (file) => {
                    if (!isLiveFile(file)) {
                        return;
                    }
                    live = readLive();
                    watchFunctionRoots();
                    for (const environment of Object.values(server.environments)) {
                        environment.moduleGraph.invalidateAll();
                        environment.hot.send({ type: "full-reload", path: "*" });
                    }
                    report();
                };
                server.middlewares.use(pluginFunctions(server, () => live));
                watchFunctionRoots();
                server.watcher.add(liveFile);
                server.watcher.on("change", reload);
                server.watcher.on("add", reload);
                server.httpServer?.once("listening", report);
            },
        },
    ],
});
`;

export const writeDevConfig = (nefantarisDir: string): Promise<boolean> =>
    writeFileIfChanged(join(nefantarisDir, devConfigFileName), devConfigSource);

const liveFunction = ({
    file,
    rootDir,
    segments,
}: FunctionRoute): LiveFunction => ({ file, root: rootDir, segments });

export const writeDevPreview = async (
    nefantarisDir: string,
    { aliases, functions, devVars }: DevLive
): Promise<string> => {
    const instance = randomUUID();
    await writeFileIfChanged(
        join(nefantarisDir, liveFileName),
        `${JSON.stringify(
            {
                instance,
                aliases,
                functions: functions.map(liveFunction),
                devVars,
            },
            null,
            4
        )}\n`
    );
    return instance;
};

const reportedInstance = async (
    nefantarisDir: string
): Promise<string | undefined> => {
    const reportPath = join(nefantarisDir, reportFileName);
    return existsSync(reportPath) ? readFile(reportPath, "utf8") : undefined;
};

export const waitForDevPreview = async (
    nefantarisDir: string,
    instance: string,
    timeout: number
): Promise<boolean> => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if ((await reportedInstance(nefantarisDir)) === instance) {
            return true;
        }
        await delay(pollInterval);
    }
    return false;
};
