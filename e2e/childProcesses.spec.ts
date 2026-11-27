import { expect } from "@playwright/test";
import { once } from "node:events";
import { join } from "node:path";
import { childEnvironment } from "../src/run.js";
import { spawnNefInProcess } from "./commands";
import { startNefServer } from "./devServer";
import { makeTempDir, testThemeDir, writeTempSite } from "./tempSite";
import { test } from "./test";

const electronPath = "/Applications/Nefantaris.app/Contents/MacOS/Nefantaris";

const electronRuntime = {
    execPath: electronPath,
    versions: { node: "24.11.1", electron: "39.2.4" },
    env: { PATH: "/usr/bin", ELECTRON_RUN_AS_NODE: undefined },
};

const nodeRuntime = {
    execPath: "/usr/local/bin/node",
    versions: { node: "24.11.1" },
    env: { PATH: "/usr/bin" },
};

const isolatedPortBase = 4700;
const isolatedPortsPerWorker = 20;

const isServing = async (url: string): Promise<boolean> => {
    try {
        return (await fetch(url)).ok;
    } catch {
        return false;
    }
};

const hasProcessGroup = (groupId: number): boolean => {
    try {
        process.kill(-groupId, 0);
        return true;
    } catch {
        return false;
    }
};

const stopProcessGroup = (groupId: number): void => {
    if (hasProcessGroup(groupId)) {
        process.kill(-groupId, "SIGKILL");
    }
};

test.describe("child processes", () => {
    test("a child started with the Electron binary runs as Node", () => {
        expect(childEnvironment(electronPath, {}, electronRuntime)).toEqual({
            PATH: "/usr/bin",
            ELECTRON_RUN_AS_NODE: "1",
        });
        expect(
            childEnvironment(
                electronPath,
                { GIT_TERMINAL_PROMPT: "0" },
                electronRuntime
            )
        ).toEqual({
            PATH: "/usr/bin",
            GIT_TERMINAL_PROMPT: "0",
            ELECTRON_RUN_AS_NODE: "1",
        });
    });

    test("other children inside Electron, and every child under Node, keep their environment", () => {
        expect(childEnvironment("git", {}, electronRuntime)).toEqual({
            PATH: "/usr/bin",
            ELECTRON_RUN_AS_NODE: undefined,
        });
        expect(childEnvironment(nodeRuntime.execPath, {}, nodeRuntime)).toEqual(
            { PATH: "/usr/bin" }
        );
        expect(childEnvironment("npm", { CI: "1" }, nodeRuntime)).toEqual({
            PATH: "/usr/bin",
            CI: "1",
        });
        expect(childEnvironment(process.execPath)).toEqual(
            process.versions.electron === undefined
                ? process.env
                : { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
        );
    });

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        test(`nef dev stops its Vite child and frees the port on ${signal}`, async ({}, testInfo) => {
            test.setTimeout(300_000);
            const siteDir = join(
                await makeTempDir(`dev-${signal.toLowerCase()}`),
                "site"
            );
            await writeTempSite(siteDir, {
                source: testThemeDir,
                version: "local",
            });
            const server = await startNefServer(
                ["dev", siteDir],
                spawnNefInProcess,
                isolatedPortBase +
                    testInfo.parallelIndex * isolatedPortsPerWorker
            );
            const groupId = server.child.pid ?? 0;
            try {
                expect(await isServing(server.url)).toBe(true);
                const exited = once(server.child, "exit");

                server.child.kill(signal);

                const [code, exitSignal] = await exited;
                expect({ code, exitSignal }).toEqual({
                    code: null,
                    exitSignal: signal,
                });
                await expect
                    .poll(() => hasProcessGroup(groupId), { timeout: 30_000 })
                    .toBe(false);
                expect(await isServing(server.url)).toBe(false);
            } finally {
                stopProcessGroup(groupId);
            }
        });
    }
});
