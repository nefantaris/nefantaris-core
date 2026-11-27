import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { SiteContent } from "../content/index.js";
import { toPosix } from "../listFiles.js";
import { childThemeDirFor } from "../themes/files.js";
import { installedThemeSources } from "../themes/index.js";
import { copyFileIfChanged, writeFileIfChanged } from "../writeIfChanged.js";
import { siteStylesheetFileName } from "./customization.js";

export const editorDirName = "editor";

const bridgeFileName = "bridge.ts";
const bridgeModuleFileNames = [bridgeFileName, "errors.ts", "narrow.ts"];
const sourcesFileName = "sources.ts";
const filesFileName = "files.ts";
const projectThemeDir = "src/theme";
const projectStylesheet = `src/${siteStylesheetFileName}`;
const bridgeScriptTag = `<script type="module" src="/${editorDirName}/${bridgeFileName}"></script>`;
const headCloseTag = "</head>";

const routeSourcesModule = (siteDir: string, content: SiteContent): string =>
    `export const routeSources: Record<string, string> = ${JSON.stringify(
        Object.fromEntries(
            content.routes.flatMap((route) =>
                route.sourceFile === undefined
                    ? []
                    : [
                          [
                              route.path,
                              toPosix(relative(siteDir, route.sourceFile)),
                          ],
                      ]
            )
        ),
        null,
        4
    )};\n`;

export const writeEditorSources = (
    nefantarisDir: string,
    siteDir: string,
    content: SiteContent
): Promise<boolean> =>
    writeFileIfChanged(
        join(nefantarisDir, editorDirName, sourcesFileName),
        routeSourcesModule(siteDir, content)
    );

const isInside = (dir: string, path: string): boolean => {
    const relativePath = relative(dir, path);
    return !relativePath.startsWith("..") && !isAbsolute(relativePath);
};

const siteOwnedProjectFiles = async (
    siteDir: string,
    themeDir: string
): Promise<Record<string, string>> => {
    const files: Record<string, string> = {};
    const themeSources = await installedThemeSources(
        themeDir,
        childThemeDirFor(siteDir)
    );
    for (const [file, source] of themeSources) {
        if (isInside(siteDir, source)) {
            files[`${projectThemeDir}/${file}`] = toPosix(
                relative(siteDir, source)
            );
        }
    }
    if (existsSync(join(siteDir, siteStylesheetFileName))) {
        files[projectStylesheet] = siteStylesheetFileName;
    }
    return files;
};

export const writeEditorFiles = async (
    nefantarisDir: string,
    siteDir: string,
    themeDir: string
): Promise<boolean> =>
    writeFileIfChanged(
        join(nefantarisDir, editorDirName, filesFileName),
        `export const siteFiles: Record<string, string> = ${JSON.stringify(
            await siteOwnedProjectFiles(siteDir, themeDir),
            null,
            4
        )};\n`
    );

const withBridgeScript = (html: string, isEditor: boolean): string => {
    const withoutScript = html.replace(`${bridgeScriptTag}\n`, "");
    return isEditor
        ? withoutScript.replace(
              headCloseTag,
              `${bridgeScriptTag}\n${headCloseTag}`
          )
        : withoutScript;
};

export type EditorBridgeOptions = {
    templateDir: string;
    nefantarisDir: string;
    siteDir: string;
    themeDir: string;
    content: SiteContent;
    isEditor: boolean;
};

export const writeEditorBridge = async ({
    templateDir,
    nefantarisDir,
    siteDir,
    themeDir,
    content,
    isEditor,
}: EditorBridgeOptions): Promise<void> => {
    const editorDir = join(nefantarisDir, editorDirName);
    if (isEditor) {
        for (const fileName of bridgeModuleFileNames) {
            await copyFileIfChanged(
                join(templateDir, editorDirName, fileName),
                join(editorDir, fileName)
            );
        }
        await writeEditorSources(nefantarisDir, siteDir, content);
        await writeEditorFiles(nefantarisDir, siteDir, themeDir);
    } else {
        await rm(editorDir, { recursive: true, force: true });
    }
    const indexHtmlPath = join(nefantarisDir, "index.html");
    await writeFileIfChanged(
        indexHtmlPath,
        withBridgeScript(await readFile(indexHtmlPath, "utf8"), isEditor)
    );
};
