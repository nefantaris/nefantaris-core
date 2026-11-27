import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { siteStylesheetFileName } from "../instantiate/customization.js";
import { partsTargetedIn } from "../themes/parts.js";
import type { CheckContext } from "./context.js";
import { finding, type Finding } from "./rules.js";

export const styleFindings = async ({
    siteDir,
    manifest,
}: CheckContext): Promise<Finding[]> => {
    const stylesheetPath = join(siteDir, siteStylesheetFileName);
    if (!existsSync(stylesheetPath)) {
        return [];
    }
    const stylesheet = await readFile(stylesheetPath, "utf8");
    return partsTargetedIn(stylesheet)
        .filter(({ part }) => !Object.hasOwn(manifest.parts, part))
        .map(({ part, line }) =>
            finding(
                "styles/unknown-part",
                { file: siteStylesheetFileName, line },
                `[data-part="${part}"] is not a part theme "${manifest.name}" declares; if the theme renamed or removed it, this rule no longer matches anything.`
            )
        );
};
