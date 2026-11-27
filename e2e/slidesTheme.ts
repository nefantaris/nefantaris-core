import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../src/narrow.js";
import { amendJsonFile, writeThemeDir } from "./tempSite";

const slidesComponent = `import type { DirectiveProps } from "nefantaris";

const Slides = ({ images, settings }: DirectiveProps) => (
    <ul data-directive="slides" data-width={settings.width}>
        {images.map((image) => (
            <li key={image.src}>
                <img
                    src={image.src}
                    alt={image.alt}
                    title={image.title ?? undefined}
                />
            </li>
        ))}
    </ul>
);

export default Slides;
`;

export const writeSlidesTheme = async (
    themeDir: string,
    schema: Record<string, unknown> = {}
): Promise<void> => {
    await writeThemeDir(themeDir);
    await writeFile(
        join(themeDir, "directives", "Slides.tsx"),
        slidesComponent
    );
    const manifestPath = join(themeDir, "theme.json");
    const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!isRecord(manifest) || !isRecord(manifest.directives)) {
        throw new Error(`${manifestPath} has no directives`);
    }
    await amendJsonFile(manifestPath, {
        directives: {
            ...manifest.directives,
            slides: {
                path: "directives/Slides.tsx",
                label: "Slides",
                body: "images",
                ...schema,
            },
        },
    });
};
