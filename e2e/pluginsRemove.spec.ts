import { expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../src/narrow.js";
import { installPluginDependencies } from "../src/plugins/store.js";
import { runNef, type CommandResult } from "./commands";
import {
    createPluginRepo,
    makeTempDir,
    testPluginName,
    testThemeDir,
    writeTempSite,
    writeThemeDir,
} from "./tempSite";
import { test } from "./test";

const otherPluginName = "nefantaris-plugin-other";

const themeEntry = JSON.stringify({ source: testThemeDir, version: "local" });

const writePluginSite = async (
    label: string,
    config: string
): Promise<string> => {
    const siteDir = join(await makeTempDir(label), "site");
    await mkdir(siteDir, { recursive: true });
    await writeFile(join(siteDir, "nefantaris.json"), config);
    return siteDir;
};

const readConfig = (siteDir: string): Promise<string> =>
    readFile(join(siteDir, "nefantaris.json"), "utf8");

const readConfiguredPlugins = async (siteDir: string): Promise<unknown> => {
    const config: unknown = JSON.parse(await readConfig(siteDir));
    return isRecord(config) ? config.plugins : undefined;
};

const removePlugin = (name: string, siteDir: string): Promise<CommandResult> =>
    runNef(["plugins", "remove", name, siteDir]);

test.describe("nef plugins remove", () => {
    test("removes one entry from a multi-line array, keeping indentation, CRLF line endings, key order, and a missing final newline", async () => {
        const siteDir = await writePluginSite(
            "plugins-remove-crlf",
            [
                "{",
                '  "plugins": [',
                `    "${otherPluginName}",`,
                `    { "name": "${testPluginName}", "source": "./plugins/${testPluginName}", "version": "local" },`,
                '    "nefantaris-plugin-last"',
                "  ],",
                '  "name": "Site",',
                `  "theme": ${themeEntry}`,
                "}",
            ].join("\r\n")
        );

        const result = await removePlugin(testPluginName, siteDir);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`Removed "${testPluginName}"`);
        expect(await readConfig(siteDir)).toBe(
            [
                "{",
                '  "plugins": [',
                `    "${otherPluginName}",`,
                '    "nefantaris-plugin-last"',
                "  ],",
                '  "name": "Site",',
                `  "theme": ${themeEntry}`,
                "}",
            ].join("\r\n")
        );
    });

    test("keeps a one-line array on one line and leaves an empty array behind", async () => {
        const siteDir = await writePluginSite(
            "plugins-remove-inline",
            `{\n    "name": "Site",\n    "plugins": ["${otherPluginName}", "${testPluginName}"],\n    "theme": ${themeEntry}\n}\n`
        );

        const first = await removePlugin(otherPluginName, siteDir);

        expect(first.exitCode, first.stderr).toBe(0);
        expect(await readConfig(siteDir)).toBe(
            `{\n    "name": "Site",\n    "plugins": ["${testPluginName}"],\n    "theme": ${themeEntry}\n}\n`
        );

        const second = await removePlugin(testPluginName, siteDir);

        expect(second.exitCode, second.stderr).toBe(0);
        expect(await readConfig(siteDir)).toBe(
            `{\n    "name": "Site",\n    "plugins": [],\n    "theme": ${themeEntry}\n}\n`
        );
    });

    test("leaves the file alone when the plugin is not enabled", async () => {
        const config = `{\n    "name": "Site",\n    "theme": ${themeEntry},\n    "plugins": ["${otherPluginName}"]\n}\n`;
        const siteDir = await writePluginSite("plugins-remove-absent", config);

        const result = await removePlugin(testPluginName, siteDir);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`does not enable "${testPluginName}"`);
        expect(await readConfig(siteDir)).toBe(config);
    });

    test("refuses to remove a plugin the site's theme requires", async () => {
        const root = await makeTempDir("plugins-remove-required");
        const repo = await createPluginRepo(join(root, "plugin-repo"));
        const pin = {
            name: testPluginName,
            source: repo.url,
            version: repo.tag,
        };
        const themeDir = join(root, "theme");
        await writeThemeDir(themeDir, [pin]);
        const siteDir = join(root, "site");
        await writeTempSite(siteDir, { source: themeDir, version: "local" }, [
            pin,
        ]);
        const before = await readConfig(siteDir);

        const result = await removePlugin(testPluginName, siteDir);
        const inspection = await runNef(["inspect", siteDir, "--json"]);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
            `theme "nefantaris-test-theme" requires the plugin "${testPluginName}", so it stays enabled while the site uses this theme`
        );
        expect(await readConfig(siteDir)).toBe(before);
        expect(inspection.exitCode, inspection.stderr).toBe(0);
        expect(JSON.parse(inspection.stdout)).toHaveProperty("pluginDetails", [
            {
                name: testPluginName,
                source: repo.url,
                version: repo.tag,
                requiredByTheme: true,
                error: null,
                blocks: [],
                settings: {},
                settingValues: {},
                head: [],
                functions: [],
            },
        ]);
    });

    test("deletes the git snapshot nef plugins add fetched", async () => {
        const root = await makeTempDir("plugins-remove-snapshot");
        const repo = await createPluginRepo(join(root, "plugin-repo"));
        const siteDir = join(root, "site");
        await writeTempSite(
            siteDir,
            { source: testThemeDir, version: "local" },
            [otherPluginName]
        );
        const cacheDir = join(siteDir, ".nefantaris", "plugins");

        const added = await runNef([
            "plugins",
            "add",
            testPluginName,
            siteDir,
            "--source",
            repo.url,
            "--version",
            repo.tag,
        ]);
        const inspection = await runNef(["inspect", siteDir, "--json"]);

        expect(added.exitCode, added.stderr).toBe(0);
        expect(await readdir(cacheDir)).toHaveLength(1);
        expect(JSON.parse(inspection.stdout)).toMatchObject({
            pluginDetails: [
                {
                    name: otherPluginName,
                    source: null,
                    version: null,
                    requiredByTheme: false,
                    error: expect.stringContaining(
                        `Plugin "${otherPluginName}" was not found`
                    ),
                },
                {
                    name: testPluginName,
                    source: repo.url,
                    version: repo.tag,
                    requiredByTheme: false,
                    error: null,
                },
            ],
        });

        const removed = await removePlugin(testPluginName, siteDir);

        expect(removed.exitCode, removed.stderr).toBe(0);
        expect(await readdir(cacheDir)).toEqual([]);
        expect(await readConfiguredPlugins(siteDir)).toEqual([otherPluginName]);
    });

    test("the dependency store empties when no enabled plugin provides a package", async () => {
        const storeDir = join(
            await makeTempDir("plugins-remove-store"),
            "plugin-store"
        );
        await mkdir(join(storeDir, "node_modules", "date-fns"), {
            recursive: true,
        });
        await writeFile(join(storeDir, "package.json"), "{}\n");

        await installPluginDependencies(storeDir, {});

        expect(existsSync(storeDir)).toBe(false);
    });
});
