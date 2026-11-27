import { existsSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { isSkippedThemeEntry } from "./files.js";

export type ThemeTreeWatch = { restart: () => void; close: () => void };

export const watchThemeTree = (
    dir: string,
    onChange: (entry: string | null) => void
): ThemeTreeWatch => {
    const watchers = new Map<string, FSWatcher>();

    const forget = (name: string): void => {
        watchers.get(name)?.close();
        watchers.delete(name);
    };

    const watchEntry = (name: string, watcher: FSWatcher): void => {
        watcher.on("error", () => forget(name));
        watchers.set(name, watcher);
    };

    const armDirectories = (): void => {
        for (const name of [...watchers.keys()]) {
            if (name !== "" && !existsSync(join(dir, name))) {
                forget(name);
            }
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (
                entry.isDirectory() &&
                !isSkippedThemeEntry(entry.name) &&
                !watchers.has(entry.name)
            ) {
                watchEntry(
                    entry.name,
                    watch(join(dir, entry.name), { recursive: true }, () =>
                        onChange(entry.name)
                    )
                );
            }
        }
    };

    const close = (): void => {
        for (const name of [...watchers.keys()]) {
            forget(name);
        }
    };

    const restart = (): void => {
        close();
        if (!existsSync(dir)) {
            return;
        }
        watchEntry(
            "",
            watch(dir, (_event, fileName) => {
                if (existsSync(dir)) {
                    armDirectories();
                }
                if (fileName === null || !isSkippedThemeEntry(fileName)) {
                    onChange(fileName);
                }
            })
        );
        armDirectories();
    };

    restart();
    return { restart, close };
};
