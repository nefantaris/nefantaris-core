import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { listFiles } from "./listFiles.js";

export const writeFileIfChanged = async (
    filePath: string,
    contents: string | Buffer
): Promise<boolean> => {
    const next = Buffer.from(contents);
    if (existsSync(filePath) && next.equals(await readFile(filePath))) {
        return false;
    }
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, next);
    return true;
};

export const copyFileIfChanged = async (
    sourcePath: string,
    targetPath: string
): Promise<boolean> =>
    writeFileIfChanged(targetPath, await readFile(sourcePath));

export const mirrorDirectory = async (
    sourceDir: string,
    targetDir: string,
    selectedFiles?: string[]
): Promise<void> => {
    const sourceFiles = selectedFiles ?? (await listFiles(sourceDir));
    for (const file of sourceFiles) {
        await copyFileIfChanged(join(sourceDir, file), join(targetDir, file));
    }
    const kept = new Set(sourceFiles);
    for (const file of await listFiles(targetDir)) {
        if (!kept.has(file)) {
            await rm(join(targetDir, file));
        }
    }
};
