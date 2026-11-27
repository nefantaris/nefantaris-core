import { test as base } from "@playwright/test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const isKeepingTempDirs = process.env.NEFANTARIS_KEEP_E2E_TMP === "1";

const removalSettleMs = 250;
const removalAttempts = 4;

const removeTempDir = async (dir: string): Promise<void> => {
    for (let attempt = 0; attempt < removalAttempts; attempt += 1) {
        await rm(dir, { recursive: true, force: true, maxRetries: 5 });
        await sleep(removalSettleMs);
        if (!existsSync(dir)) {
            return;
        }
    }
};

let runningTestTempDirs: string[] | undefined;

export const runningTestTempDirList = (): string[] => {
    if (runningTestTempDirs === undefined) {
        throw new Error(
            'Temp dirs can only be made inside a test that imports "test" from e2e/test.ts, which removes them when the test finishes'
        );
    }
    return runningTestTempDirs;
};

export const test = base.extend<{ tempDirCleanup: void }>({
    tempDirCleanup: [
        async ({}, use, testInfo) => {
            const tempDirs: string[] = [];
            runningTestTempDirs = tempDirs;
            await use();
            runningTestTempDirs = undefined;
            if (isKeepingTempDirs) {
                for (const dir of tempDirs) {
                    testInfo.annotations.push({
                        type: "kept temp dir",
                        description: dir,
                    });
                }
                return;
            }
            await Promise.all(tempDirs.map(removeTempDir));
        },
        { auto: true },
    ],
});
