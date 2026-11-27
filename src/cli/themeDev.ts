import { pluginBlockModules } from "../blocks.js";
import { installTheme } from "../themes/index.js";
import { watchThemeTree } from "../themes/watch.js";
import { prepareThemeWorkspace } from "../themes/workspace.js";
import { runTool } from "../tools.js";

export const runThemeDev = async (
    themeDirArg: string,
    viteArgs: string[]
): Promise<void> => {
    const { themeDir, workDir, siteDir, manifest, plugins } =
        await prepareThemeWorkspace(themeDirArg);
    const pluginBlocks = pluginBlockModules(plugins.plugins);

    let reinstallTimer: NodeJS.Timeout | undefined;
    const themeWatch = watchThemeTree(themeDir, () => {
        clearTimeout(reinstallTimer);
        reinstallTimer = setTimeout(() => {
            void installTheme({
                siteDir,
                nefantarisDir: workDir,
                manifest,
                pluginBlocks,
            });
        }, 100);
    });

    console.log(
        `Previewing theme "${manifest.name}" against the Nefantaris fixture corpus`
    );
    try {
        await runTool(workDir, "vite", viteArgs, workDir);
    } finally {
        themeWatch.close();
    }
};
