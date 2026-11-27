import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { amendJsonFile, testThemeDir, writeTempSite } from "./tempSite";

export const behaviourPluginName = "nefantaris-plugin-greeter";
export const widgetOrigin = "https://widgets.example.com";
export const devSecret = "dev-secret-value";

export const behaviourManifest = {
    name: behaviourPluginName,
    contract: 1,
    settings: {
        greeting: {
            type: "text",
            label: "Greeting",
            default: "Hello",
            example: "Ahoy",
        },
        widgetKey: {
            type: "text",
            label: "Widget key",
            description: "Turns the widget script on when it is set.",
            default: "",
        },
        tone: {
            type: "select",
            label: "Tone",
            options: [
                { value: "warm", label: "Warm" },
                { value: "brisk", label: "Brisk" },
            ],
            default: "warm",
        },
        badge: { type: "image", label: "Badge", default: null },
    },
    provides: {
        directives: {
            greeter: {
                path: "src/Greeter.tsx",
                label: "Greeter",
                description: "Greets someone by name.",
                body: "none",
                attributes: {
                    to: { type: "text", label: "Who", required: true },
                    link: { type: "url", label: "Link" },
                    size: {
                        type: "select",
                        label: "Size",
                        options: [
                            { value: "small", label: "Small" },
                            { value: "large", label: "Large" },
                        ],
                        default: "small",
                    },
                },
            },
        },
        functions: "functions/",
        head: [
            {
                tag: "script",
                attributes: {
                    src: `${widgetOrigin}/loader.js?key={{widgetKey}}`,
                    async: true,
                    "data-tone": "{{tone}}",
                },
                when: "widgetKey",
            },
            {
                tag: "link",
                attributes: { rel: "preconnect", href: `${widgetOrigin}/` },
                when: "widgetKey",
            },
        ],
    },
};

const pluginFiles: Record<string, string> = {
    "plugin.json": `${JSON.stringify(behaviourManifest, null, 4)}\n`,
    "src/Greeter.tsx": `import type { PropsWithChildren } from "react";

type GreeterProps = PropsWithChildren<{
    attributes: Record<string, string>;
    pluginSettings: Record<string, unknown>;
}>;

export default function Greeter({ attributes, pluginSettings }: GreeterProps) {
    const greeting =
        typeof pluginSettings.greeting === "string"
            ? pluginSettings.greeting
            : "";
    return (
        <p data-greeter={attributes.size} className="text-brand-primary">
            {greeting}, {attributes.to}
        </p>
    );
}
`,
    "src/reply.ts": `export const replyTo = (name: string): string => \`Hello, \${name}\`;
`,
    "functions/api/greet.ts": `import { replyTo } from "../../src/reply";

type Context = {
    request: Request;
    env: Record<string, unknown>;
    waitUntil: (promise: Promise<unknown>) => void;
};

export const onRequestPost = async ({ request, env, waitUntil }: Context) => {
    const body = (await request.json()) as { name: string };
    waitUntil(Promise.resolve());
    return Response.json({
        reply: replyTo(body.name),
        secret: env.GREETER_SECRET ?? null,
        origin: request.headers.get("origin"),
    });
};
`,
    "functions/api/greet/[name].ts": `export const onRequestGet = ({ params }: { params: { name: string } }) =>
    new Response(\`Hi, \${params.name}\`);
`,
    "functions/files/[[path]].ts": `export const onRequest = ({ params }: { params: { path: string[] } }) =>
    Response.json({ path: params.path });
`,
    "test/greeter.test.ts": "throw new Error('never copied');\n",
    "package.json": '{ "name": "never-copied", "private": true }\n',
    "tsconfig.json": "{}\n",
    "README.md": "# Greeter\n",
};

export const writeBehaviourPlugin = async (
    pluginDir: string
): Promise<void> => {
    for (const [file, contents] of Object.entries(pluginFiles)) {
        const target = join(pluginDir, ...file.split("/"));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, contents);
    }
};

export const amendBehaviourManifest = (
    pluginDir: string,
    patch: Record<string, unknown>
): Promise<void> => amendJsonFile(join(pluginDir, "plugin.json"), patch);

export const greeterPage = `---
title: Greeter
description: A page that greets someone through a block a plugin provides.
---

::greeter{to="Ada" link="/about" size="large"}
`;

export const writeBehaviourSite = async (
    siteDir: string,
    page: string = greeterPage
): Promise<string> => {
    const pluginDir = join(siteDir, "plugins", behaviourPluginName);
    await writeTempSite(siteDir, { source: testThemeDir, version: "local" }, [
        behaviourPluginName,
    ]);
    await writeBehaviourPlugin(pluginDir);
    await writeFile(join(siteDir, "content", "pages", "greeter.md"), page);
    return pluginDir;
};
