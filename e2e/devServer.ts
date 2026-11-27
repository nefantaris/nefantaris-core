import { expect } from "@playwright/test";
import type { ChildProcess } from "node:child_process";
import { spawnNef } from "./commands";

export type DevServer = {
    url: string;
    child: ChildProcess;
    output: () => string;
    stop: () => void;
};

const firstDevPort = 4391;
const localUrlPattern = /Local:\s+(http:\/\/localhost:\d+)/;
const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

export const devUrlIn = (output: string): string | undefined =>
    localUrlPattern.exec(output.replace(ansiPattern, ""))?.[1];

export const startNefServer = async (
    args: string[],
    spawnServer: (serverArgs: string[]) => ChildProcess = spawnNef,
    firstPort: number = firstDevPort
): Promise<DevServer> => {
    const child = spawnServer([...args, "--port", String(firstPort)]);
    let output = "";
    const collect = (chunk: Buffer): void => {
        output += chunk.toString();
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const stop = (): void => {
        if (child.pid !== undefined && child.exitCode === null) {
            process.kill(-child.pid, "SIGTERM");
        }
    };
    try {
        await expect
            .poll(() => devUrlIn(output), {
                timeout: 180_000,
                intervals: [500],
            })
            .toBeDefined();
    } catch (error) {
        stop();
        throw error;
    }
    return { url: devUrlIn(output) ?? "", child, output: () => output, stop };
};

export const startDev = (
    siteDir: string,
    flags: string[] = []
): Promise<DevServer> => startNefServer(["dev", siteDir, ...flags]);
