import { expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { listFiles } from "../src/listFiles.js";
import { isRecord } from "../src/narrow.js";
import { loadPluginManifest } from "../src/plugins/manifest.js";
import {
    amendBehaviourManifest,
    behaviourManifest,
    behaviourPluginName,
    devSecret,
    widgetOrigin,
    writeBehaviourPlugin,
    writeBehaviourSite,
} from "./behaviourPlugin";
import { runNef, type CommandResult } from "./commands";
import { startDev } from "./devServer";
import { amendJsonFile, makeTempDir } from "./tempSite";
import { test } from "./test";
import { waitForHydration } from "./waitForHydration";

const otherPluginName = "nefantaris-plugin-echo";

const behaviourSite = async (label: string): Promise<string> => {
    const siteDir = join(await makeTempDir(label), "site");
    await writeBehaviourSite(siteDir);
    return siteDir;
};

const readText = (file: string): Promise<string> => readFile(file, "utf8");

const configText = (siteDir: string): Promise<string> =>
    readText(join(siteDir, "nefantaris.json"));

const setSetting = (
    siteDir: string,
    setting: string,
    value: string
): Promise<CommandResult> =>
    runNef(["plugins", "set", behaviourPluginName, setting, value, siteDir]);

const unsetSetting = (
    siteDir: string,
    setting: string
): Promise<CommandResult> =>
    runNef(["plugins", "unset", behaviourPluginName, setting, siteDir]);

const expectSuccess = (result: CommandResult): void => {
    expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
};

const writeEchoPlugin = async (
    siteDir: string,
    provides: Record<string, unknown>,
    files: Record<string, string> = {}
): Promise<void> => {
    const pluginDir = join(siteDir, "plugins", otherPluginName);
    await mkdir(pluginDir, { recursive: true });
    await writeFile(
        join(pluginDir, "plugin.json"),
        JSON.stringify({ name: otherPluginName, contract: 1, provides })
    );
    for (const [file, contents] of Object.entries(files)) {
        await mkdir(dirname(join(pluginDir, file)), { recursive: true });
        await writeFile(join(pluginDir, file), contents);
    }
    await amendJsonFile(join(siteDir, "nefantaris.json"), {
        plugins: [behaviourPluginName, otherPluginName],
    });
};

const inspect = async (siteDir: string): Promise<Record<string, unknown>> => {
    const result = await runNef(["inspect", siteDir, "--json"]);
    expectSuccess(result);
    const parsed: unknown = JSON.parse(result.stdout);
    if (!isRecord(parsed)) {
        throw new Error("nef inspect did not print an object");
    }
    return parsed;
};

type CallableRoute = {
    onRequestPost: (context: unknown) => Promise<Response>;
};

const isCallableRoute = (value: unknown): value is CallableRoute =>
    isRecord(value) && typeof value.onRequestPost === "function";

const importBundledRoute = async (file: string): Promise<CallableRoute> => {
    const moduleFile = join(await makeTempDir("behaviour-route"), "route.mjs");
    await copyFile(file, moduleFile);
    const loaded: unknown = await import(pathToFileURL(moduleFile).href);
    if (!isCallableRoute(loaded)) {
        throw new Error(`${file} does not export onRequestPost`);
    }
    return loaded;
};

const generatedRoutes = [
    "api/greet.js",
    "api/greet/[name].js",
    "files/[[path]].js",
];

test.describe("plugins that provide blocks, functions, settings, and head tags", () => {
    test("nef build renders the block, bundles the functions beside the site's own, writes settings, and cleans up after removal", async () => {
        test.setTimeout(600_000);
        const siteDir = await behaviourSite("behaviour-build");
        const functionsDir = join(siteDir, "functions");
        const ownRoute =
            "export const onRequestGet = () => new Response('own');\n";
        await mkdir(join(functionsDir, "api"), { recursive: true });
        await writeFile(join(functionsDir, "api", "own.ts"), ownRoute);

        const built = await runNef(["build", siteDir]);

        expectSuccess(built);
        const page = await readText(
            join(siteDir, "dist", "greeter", "index.html")
        );
        expect(page).toContain('data-greeter="large"');
        expect(page).toContain("Hello<!-- -->, <!-- -->Ada");
        expect(page).not.toContain("data-nefantaris-plugin");
        expect(await listFiles(functionsDir)).toEqual(
            [".gitignore", "api/own.ts", ...generatedRoutes].sort()
        );
        expect(await readText(join(functionsDir, ".gitignore"))).toBe(
            `/.gitignore\n${generatedRoutes.map((route) => `/${route}`).join("\n")}\n`
        );
        expect(await readText(join(siteDir, ".gitignore"))).toContain(
            ".dev.vars"
        );
        expect(
            await listFiles(
                join(
                    siteDir,
                    ".nefantaris",
                    "src",
                    "plugins",
                    behaviourPluginName
                )
            )
        ).toEqual(["plugin.json", "src/Greeter.tsx", "src/reply.ts"]);
        const route = await importBundledRoute(
            join(functionsDir, "api", "greet.js")
        );
        const response = await route.onRequestPost({
            request: new Request("https://site.test/api/greet", {
                method: "POST",
                headers: { origin: "https://site.test" },
                body: JSON.stringify({ name: "Bo" }),
            }),
            env: { GREETER_SECRET: "production" },
            waitUntil: () => undefined,
        });
        expect(await response.json()).toEqual({
            reply: "Hello, Bo",
            secret: "production",
            origin: "https://site.test",
        });

        const before = await configText(siteDir);
        const rejected = await setSetting(siteDir, "tone", "loud");
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr).toContain(
            '"plugins[0].settings.tone": "loud" is not one of the choices "warm", "brisk", so nothing was written.'
        );
        expect(await configText(siteDir)).toBe(before);
        expectSuccess(await setSetting(siteDir, "widgetKey", "k 1/2"));
        expectSuccess(await setSetting(siteDir, "greeting", "Howdy"));
        expect(await configText(siteDir)).toContain(
            `"plugins": [{ "name": "${behaviourPluginName}", "settings": { "widgetKey": "k 1/2", "greeting": "Howdy" } }]`
        );

        expectSuccess(await runNef(["build", siteDir]));

        const configured = await readText(
            join(siteDir, "dist", "greeter", "index.html")
        );
        expect(configured).toContain("Howdy<!-- -->, <!-- -->Ada");
        expect(configured).toContain(
            `<script src="${widgetOrigin}/loader.js?key=k%201%2F2" async data-tone="warm" data-nefantaris-plugin="${behaviourPluginName}"></script>`
        );
        expect(configured).toContain(
            `<link rel="preconnect" href="${widgetOrigin}/" data-nefantaris-plugin="${behaviourPluginName}" />`
        );
        expect(await readText(join(siteDir, "dist", "index.html"))).toContain(
            `${widgetOrigin}/loader.js?key=k%201%2F2`
        );

        expectSuccess(await unsetSetting(siteDir, "widgetKey"));
        expectSuccess(await unsetSetting(siteDir, "greeting"));
        expect(await configText(siteDir)).toBe(before);

        expectSuccess(
            await runNef(["plugins", "remove", behaviourPluginName, siteDir])
        );
        const orphaned = await runNef(["build", siteDir]);
        expect(orphaned.exitCode).toBe(1);
        expect(orphaned.stderr).toContain(
            'Unknown directive ":::greeter". Neither the theme nor an enabled plugin provides a block named "greeter".'
        );
        await rm(join(siteDir, "content", "pages", "greeter.md"));

        expectSuccess(await runNef(["build", siteDir]));

        expect(await listFiles(functionsDir)).toEqual(["api/own.ts"]);
        expect(await readText(join(functionsDir, "api", "own.ts"))).toBe(
            ownRoute
        );
        expect(existsSync(join(siteDir, ".nefantaris", "src", "plugins"))).toBe(
            false
        );
    });

    test("nef dev routes requests to the plugin's functions with .dev.vars and applies setting writes live", async ({
        page,
        request,
    }) => {
        test.setTimeout(300_000);
        const siteDir = await behaviourSite("behaviour-dev");
        await writeFile(
            join(siteDir, ".dev.vars"),
            `GREETER_SECRET="${devSecret}"\n`
        );
        const server = await startDev(siteDir);
        try {
            const greeted = await request.post(`${server.url}/api/greet`, {
                data: { name: "Ada" },
                headers: { origin: server.url },
            });
            expect(greeted.status()).toBe(200);
            expect(await greeted.json()).toEqual({
                reply: "Hello, Ada",
                secret: devSecret,
                origin: server.url,
            });
            const named = await request.get(`${server.url}/api/greet/Bo%20Lee`);
            expect(await named.text()).toBe("Hi, Bo Lee");
            const nested = await request.get(`${server.url}/files/a/b.txt`);
            expect(await nested.json()).toEqual({ path: ["a", "b.txt"] });
            const bare = await request.get(`${server.url}/files`);
            expect(await bare.json()).toEqual({ path: [] });
            const unhandled = await request.get(`${server.url}/api/greet`);
            expect(unhandled.headers()["content-type"]).toContain("text/html");

            await writeFile(
                join(siteDir, ".dev.vars"),
                "GREETER_SECRET=rotated\n"
            );
            const rotated = await request.post(`${server.url}/api/greet`, {
                data: { name: "Cy" },
            });
            expect(await rotated.json()).toMatchObject({ secret: "rotated" });

            await page.goto(`${server.url}/greeter`);
            await waitForHydration(page);
            await expect(page.locator("[data-greeter]")).toHaveText(
                "Hello, Ada"
            );
            await expect(
                page.locator("script[data-nefantaris-plugin]")
            ).toHaveCount(0);

            expectSuccess(await setSetting(siteDir, "greeting", "Howdy"));
            expectSuccess(await setSetting(siteDir, "widgetKey", "live"));

            await expect
                .poll(
                    async () => {
                        await page.reload();
                        return page
                            .locator(
                                `script[src="${widgetOrigin}/loader.js?key=live"]`
                            )
                            .count();
                    },
                    { timeout: 30_000 }
                )
                .toBe(1);
            await expect(page.locator("[data-greeter]")).toHaveText(
                "Howdy, Ada"
            );
        } finally {
            server.stop();
        }
    });

    test("nef eject writes the plugin's source, bundled functions, settings, and head tags", async () => {
        test.setTimeout(300_000);
        const siteDir = await behaviourSite("behaviour-eject");
        expectSuccess(await setSetting(siteDir, "widgetKey", "ejected"));
        const outDir = join(siteDir, "..", "ejected");

        expectSuccess(await runNef(["eject", siteDir, "--out", outDir]));

        expect(await listFiles(join(outDir, "functions"))).toEqual(
            generatedRoutes
        );
        expect(existsSync(join(outDir, "plugin-functions"))).toBe(false);
        expect(
            existsSync(
                join(
                    outDir,
                    "src",
                    "plugins",
                    behaviourPluginName,
                    "src",
                    "Greeter.tsx"
                )
            )
        ).toBe(true);
        expect(await readText(join(outDir, "index.html"))).toContain(
            `<script src="${widgetOrigin}/loader.js?key=ejected" async data-tone="warm" data-nefantaris-plugin="${behaviourPluginName}"></script>`
        );
        expect(
            await readText(join(outDir, "src", "generated", "content.ts"))
        ).toContain('"greeter": {\n        "greeting": "Hello",');
        expect(
            await readText(join(outDir, "src", "theme", "index.ts"))
        ).toContain(
            `import GreeterDirective from "../plugins/${behaviourPluginName}/src/Greeter";`
        );
    });

    test("a block or route two sources claim fails the build naming both", async () => {
        const blockClash = await behaviourSite("behaviour-theme-clash");
        await amendBehaviourManifest(
            join(blockClash, "plugins", behaviourPluginName),
            {
                provides: {
                    directives: { badge: "src/Greeter.tsx" },
                },
            }
        );
        const pluginBlock = await behaviourSite("behaviour-plugin-clash");
        await writeEchoPlugin(
            pluginBlock,
            { directives: { greeter: "Echo.tsx" } },
            { "Echo.tsx": "export default () => null;\n" }
        );
        const pluginRoute = await behaviourSite("behaviour-route-clash");
        await writeEchoPlugin(
            pluginRoute,
            { functions: "functions" },
            {
                "functions/api/greet/[who].js":
                    "export const onRequest = () => new Response('echo');\n",
            }
        );
        const siteRoute = await behaviourSite("behaviour-site-clash");
        await mkdir(join(siteRoute, "functions", "files"), { recursive: true });
        await writeFile(
            join(siteRoute, "functions", "files", "[[rest]].ts"),
            "export const onRequest = () => new Response('mine');\n"
        );
        const middleware = await behaviourSite("behaviour-middleware");
        await writeFile(
            join(
                middleware,
                "plugins",
                behaviourPluginName,
                "functions",
                "_middleware.ts"
            ),
            "export const onRequest = ({ next }) => next();\n"
        );

        const results = await Promise.all(
            [blockClash, pluginBlock, pluginRoute, siteRoute, middleware].map(
                (siteDir) => runNef(["build", siteDir])
            )
        );

        expect(results.map((result) => result.exitCode)).toEqual([
            1, 1, 1, 1, 1,
        ]);
        expect(results[0].stderr).toContain(
            `Plugin "${behaviourPluginName}" provides the block "badge", which theme "nefantaris-test-theme" also provides`
        );
        expect(results[1].stderr).toContain(
            `Plugins "${behaviourPluginName}" and "${otherPluginName}" both provide the block "greeter"`
        );
        expect(results[2].stderr).toContain(
            `The function route /api/greet/:who is provided by both plugin "${behaviourPluginName}" (api/greet/[name].ts) and plugin "${otherPluginName}" (api/greet/[who].js)`
        );
        expect(results[3].stderr).toContain(
            `The function route /files/:path* is provided by both the site's own functions/files/[[rest]].ts and plugin "${behaviourPluginName}" (files/[[path]].ts)`
        );
        expect(results[4].stderr).toContain(
            `plugin "${behaviourPluginName}" provides a _middleware file — a plugin's functions are routes only`
        );
        for (const siteDir of [blockClash, pluginBlock, siteRoute]) {
            expect(
                existsSync(join(siteDir, ".nefantaris", "node_modules"))
            ).toBe(false);
        }
    });

    test("nef inspect tags plugin blocks and reports each plugin's settings, head tags, routes, and load errors", async () => {
        const siteDir = await behaviourSite("behaviour-inspect");
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            plugins: [
                {
                    name: behaviourPluginName,
                    settings: { tone: "brisk" },
                },
                "nefantaris-plugin-missing",
            ],
        });

        const inspection = await inspect(siteDir);

        expect(inspection.directives).toEqual([
            "gallery",
            "columns",
            "column",
            "badge",
            "greeter",
        ]);
        expect(inspection).toHaveProperty(
            "directiveSchemas.badge.plugin",
            null
        );
        expect(inspection).toHaveProperty("directiveSchemas.greeter", {
            label: "Greeter",
            description: "Greets someone by name.",
            body: "none",
            placeholder: null,
            text: null,
            attributes: {
                to: {
                    type: "text",
                    label: "Who",
                    description: null,
                    required: true,
                    multiline: false,
                    default: null,
                    example: null,
                },
                link: {
                    type: "url",
                    label: "Link",
                    description: null,
                    required: false,
                    default: null,
                    example: null,
                },
                size: {
                    type: "select",
                    label: "Size",
                    description: null,
                    required: false,
                    options: [
                        { value: "small", label: "Small" },
                        { value: "large", label: "Large" },
                    ],
                    default: "small",
                    example: null,
                },
            },
            plugin: behaviourPluginName,
        });
        const [greeter, missing] = Array.isArray(inspection.pluginDetails)
            ? inspection.pluginDetails
            : [];
        expect(greeter).toEqual({
            name: behaviourPluginName,
            source: null,
            version: null,
            requiredByTheme: false,
            error: null,
            blocks: ["greeter"],
            settings: {
                greeting: {
                    type: "text",
                    label: "Greeting",
                    description: null,
                    group: null,
                    multiline: false,
                    default: "Hello",
                    example: "Ahoy",
                },
                widgetKey: {
                    type: "text",
                    label: "Widget key",
                    description: "Turns the widget script on when it is set.",
                    group: null,
                    multiline: false,
                    default: "",
                    example: null,
                },
                tone: {
                    type: "select",
                    label: "Tone",
                    description: null,
                    group: null,
                    css: null,
                    options: [
                        { value: "warm", label: "Warm", css: null },
                        { value: "brisk", label: "Brisk", css: null },
                    ],
                    default: "warm",
                    example: null,
                },
                badge: {
                    type: "image",
                    label: "Badge",
                    description: null,
                    group: null,
                    default: null,
                    example: null,
                },
            },
            settingValues: {
                greeting: "Hello",
                widgetKey: "",
                tone: "brisk",
                badge: null,
            },
            head: behaviourManifest.provides.head.map((tag) => ({
                ...tag,
                active: false,
            })),
            functions: ["/api/greet", "/api/greet/:name", "/files/:path*"],
        });
        expect(missing).toMatchObject({
            name: "nefantaris-plugin-missing",
            blocks: [],
            settings: {},
            head: [],
            functions: [],
        });
        expect(isRecord(missing) ? missing.error : null).toContain(
            'Plugin "nefantaris-plugin-missing" was not found'
        );
    });

    test("nef plugins set writes into a multi-line plugins array in place, keeping a pin, and refuses a plugin the site does not enable", async () => {
        const siteDir = await behaviourSite("behaviour-set");
        const configPath = join(siteDir, "nefantaris.json");
        const original = await configText(siteDir);
        const pinnedConfig = original.replace(
            `"plugins": ["${behaviourPluginName}"]`,
            [
                '"plugins": [',
                '        "nefantaris-plugin-date-fns",',
                `        { "name": "${behaviourPluginName}", "source": "./plugins/${behaviourPluginName}", "version": "local" }`,
                "    ]",
            ].join("\n")
        );
        expect(pinnedConfig).not.toBe(original);
        await writeFile(configPath, pinnedConfig);

        expectSuccess(await setSetting(siteDir, "tone", "brisk"));
        const missing = await runNef([
            "plugins",
            "set",
            "nefantaris-plugin-absent",
            "tone",
            "brisk",
            siteDir,
        ]);
        const unknown = await setSetting(siteDir, "volume", "11");

        expect(await configText(siteDir)).toBe(
            pinnedConfig.replace(
                `        { "name": "${behaviourPluginName}", "source": "./plugins/${behaviourPluginName}", "version": "local" }`,
                [
                    "        {",
                    `            "name": "${behaviourPluginName}",`,
                    `            "source": "./plugins/${behaviourPluginName}",`,
                    '            "version": "local",',
                    '            "settings": {',
                    '                "tone": "brisk"',
                    "            }",
                    "        }",
                ].join("\n")
            )
        );
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr).toContain(
            'does not enable "nefantaris-plugin-absent" — run: nef plugins add nefantaris-plugin-absent'
        );
        expect(unknown.exitCode).toBe(1);
        expect(unknown.stderr).toContain(
            `Plugin "${behaviourPluginName}" has no "volume" setting — it declares greeting, widgetKey, tone, badge`
        );

        expectSuccess(await unsetSetting(siteDir, "tone"));

        expect(await configText(siteDir)).toBe(
            pinnedConfig.replace(
                `        { "name": "${behaviourPluginName}", "source": "./plugins/${behaviourPluginName}", "version": "local" }`,
                [
                    "        {",
                    `            "name": "${behaviourPluginName}",`,
                    `            "source": "./plugins/${behaviourPluginName}",`,
                    '            "version": "local"',
                    "        }",
                ].join("\n")
            )
        );
    });

    test("nef doctor checks plugin blocks and plugin settings", async () => {
        const siteDir = join(await makeTempDir("behaviour-doctor"), "site");
        await writeBehaviourSite(
            siteDir,
            `---
title: Greeter
description: A page that greets someone through a block a plugin provides.
---

::greeter{link="/nowhere" size="huge"}
`
        );
        await amendJsonFile(join(siteDir, "nefantaris.json"), {
            plugins: [
                {
                    name: behaviourPluginName,
                    settings: {
                        tone: "loud",
                        mystery: true,
                        badge: "/assets/missing-badge.webp",
                    },
                },
            ],
        });

        const result = await runNef(["doctor", siteDir, "--json"]);

        const report: unknown = JSON.parse(result.stdout);
        const findings =
            isRecord(report) && Array.isArray(report.findings)
                ? report.findings.filter(isRecord)
                : [];
        const summary = findings
            .filter(
                (finding) =>
                    finding.file === "content/pages/greeter.md" ||
                    String(finding.key).startsWith("plugins[0]")
            )
            .map((finding) =>
                [finding.rule, finding.key ?? finding.line].join(" ")
            );
        expect(result.exitCode).toBe(1);
        expect(summary.sort()).toEqual(
            [
                "directives/invalid-attribute 6",
                "directives/missing-attribute 6",
                "images/missing-file plugins[0].settings.badge",
                "links/broken-link 6",
                "settings/invalid-value plugins[0].settings.tone",
                "settings/unknown plugins[0].settings.mystery",
            ].sort()
        );
        expect(result.stdout).toContain(
            `The \\"greeter\\" block needs \\"to\\" (Who), which plugin \\"${behaviourPluginName}\\" requires.`
        );
        expect(result.stdout).toContain(
            `Plugin \\"${behaviourPluginName}\\" has no \\"mystery\\" setting`
        );
    });
});

test.describe("plugin.json settings and head tags", () => {
    const manifestError = async (
        patch: Record<string, unknown>
    ): Promise<string> => {
        const pluginDir = join(await makeTempDir("behaviour-manifest"), "p");
        await writeBehaviourPlugin(pluginDir);
        await amendBehaviourManifest(pluginDir, patch);
        try {
            await loadPluginManifest(pluginDir);
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
        return "loaded";
    };

    const withHead = (head: unknown[]): Record<string, unknown> => ({
        provides: { ...behaviourManifest.provides, head },
    });

    const script = (
        attributes: Record<string, unknown>,
        extra: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
        tag: "script",
        attributes,
        ...extra,
    });

    const cases: {
        name: string;
        patch: Record<string, unknown>;
        error: string;
    }[] = [
        {
            name: "a setting that writes CSS",
            patch: {
                settings: {
                    ...behaviourManifest.settings,
                    tone: {
                        ...behaviourManifest.settings.tone,
                        css: "--tone",
                    },
                },
            },
            error: '"settings.tone.css" is not allowed — a plugin\'s settings never write CSS',
        },
        {
            name: "a tag other than script or link",
            patch: withHead([{ tag: "style", attributes: {} }]),
            error: '"provides.head[0].tag" must be one of "script", "link"',
        },
        {
            name: "an inline script body",
            patch: withHead([
                script({ src: `${widgetOrigin}/a.js` }, { body: "alert(1)" }),
            ]),
            error: '"provides.head[0].body" is not a recognised key',
        },
        {
            name: "an event handler attribute",
            patch: withHead([
                script({ src: `${widgetOrigin}/a.js`, onload: "alert(1)" }),
            ]),
            error: '"provides.head[0].attributes.onload" is not an attribute a plugin may set on <script>',
        },
        {
            name: "a URL that is not https",
            patch: withHead([
                script({ src: "http://widgets.example.com/a.js" }),
            ]),
            error: '"provides.head[0].attributes.src" must be an absolute https: URL',
        },
        {
            name: "a setting in place of the origin",
            patch: withHead([script({ src: "https://{{widgetKey}}/a.js" })]),
            error: '"provides.head[0].attributes.src" must be an absolute https: URL',
        },
        {
            name: "a setting the plugin does not declare",
            patch: withHead([
                script({ src: `${widgetOrigin}/a.js?id={{siteId}}` }),
            ]),
            error: '"provides.head[0].attributes.src" names the setting "siteId", which "settings" does not declare',
        },
        {
            name: "an image setting written into an attribute",
            patch: withHead([
                script({ src: `${widgetOrigin}/a.js?id={{badge}}` }),
            ]),
            error: '"provides.head[0].attributes.src" holds "badge", whose type is "image" — only text and select settings can be written into an attribute',
        },
        {
            name: "a setting in an attribute that cannot hold one",
            patch: withHead([
                script({
                    src: `${widgetOrigin}/a.js`,
                    integrity: "{{widgetKey}}",
                }),
            ]),
            error: '"provides.head[0].attributes.integrity" cannot hold a setting',
        },
        {
            name: "a condition on an undeclared setting",
            patch: withHead([
                script({ src: `${widgetOrigin}/a.js` }, { when: "siteId" }),
            ]),
            error: '"provides.head[0].when" names the setting "siteId"',
        },
        {
            name: "a link without its rel",
            patch: withHead([
                { tag: "link", attributes: { href: `${widgetOrigin}/` } },
            ]),
            error: '"provides.head[0].attributes.rel" is required on <link>',
        },
        {
            name: "an unknown provides key",
            patch: { provides: { slots: {} } },
            error: '"provides.slots" is not a recognised key — provides accepts "dependencies", "directives", "hooks", "functions", "head"',
        },
    ];

    for (const { name, patch, error } of cases) {
        test(`rejects ${name}`, async () => {
            expect(await manifestError(patch)).toContain(error);
        });
    }

    test("reads the fixture plugin", async () => {
        expect(await manifestError({})).toBe("loaded");
    });
});
