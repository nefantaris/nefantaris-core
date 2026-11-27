import { expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runNef } from "./commands";
import { makeTempDir, testPluginName, writeTestPlugin } from "./tempSite";
import { test } from "./test";

const writePluginSite = async (
    label: string,
    config: string
): Promise<string> => {
    const siteDir = join(await makeTempDir(label), "site");
    await mkdir(siteDir, { recursive: true });
    await writeFile(join(siteDir, "nefantaris.json"), config);
    await writeTestPlugin(join(siteDir, "plugins", testPluginName));
    return siteDir;
};

const readConfig = (siteDir: string): Promise<string> =>
    readFile(join(siteDir, "nefantaris.json"), "utf8");

const localPluginSource = `./plugins/${testPluginName}`;

test.describe("nef plugins add", () => {
    test("keeps two-space indentation, CRLF line endings, key order, and a missing final newline", async () => {
        const siteDir = await writePluginSite(
            "plugins-add-crlf",
            [
                "{",
                '  "plugins": [',
                '    "nefantaris-plugin-date-fns"',
                "  ],",
                '  "name": "Site",',
                '  "theme": { "source": "../theme", "version": "local" }',
                "}",
            ].join("\r\n")
        );

        const result = await runNef([
            "plugins",
            "add",
            testPluginName,
            siteDir,
        ]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(await readConfig(siteDir)).toBe(
            [
                "{",
                '  "plugins": [',
                '    "nefantaris-plugin-date-fns",',
                `    "${testPluginName}"`,
                "  ],",
                '  "name": "Site",',
                '  "theme": { "source": "../theme", "version": "local" }',
                "}",
            ].join("\r\n")
        );
    });

    test("adds a plugins key in the file's own tab indentation when there is none", async () => {
        const siteDir = await writePluginSite(
            "plugins-add-tabs",
            '{\n\t"name": "Site",\n\t"nav": []\n}\n'
        );

        const result = await runNef([
            "plugins",
            "add",
            testPluginName,
            siteDir,
            "--source",
            localPluginSource,
        ]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(await readConfig(siteDir)).toBe(
            [
                "{",
                '\t"name": "Site",',
                '\t"nav": [],',
                '\t"plugins": [',
                "\t\t{",
                `\t\t\t"name": "${testPluginName}",`,
                `\t\t\t"source": "${localPluginSource}",`,
                '\t\t\t"version": "local"',
                "\t\t}",
                "\t]",
                "}",
                "",
            ].join("\n")
        );
    });

    test("keeps a one-line plugins array on one line", async () => {
        const siteDir = await writePluginSite(
            "plugins-add-inline",
            '{\n    "name": "Site",\n    "plugins": ["nefantaris-plugin-date-fns"],\n    "nav": []\n}\n'
        );

        const result = await runNef([
            "plugins",
            "add",
            testPluginName,
            siteDir,
        ]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(await readConfig(siteDir)).toBe(
            `{\n    "name": "Site",\n    "plugins": ["nefantaris-plugin-date-fns", "${testPluginName}"],\n    "nav": []\n}\n`
        );
    });
});
