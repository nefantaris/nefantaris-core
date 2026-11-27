import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const toPosix = (path: string): string => path.split(sep).join("/");

export const listFiles = async (dir: string): Promise<string[]> => {
    if (!existsSync(dir)) {
        return [];
    }
    const entries = await readdir(dir, {
        recursive: true,
        withFileTypes: true,
    });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) =>
            toPosix(relative(dir, join(entry.parentPath, entry.name)))
        )
        .sort();
};
