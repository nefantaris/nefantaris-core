import type { SiteBlocks } from "../blocks.js";
import type { NavItem, SiteConfig } from "../config.js";
import type { SiteContent } from "../content/index.js";
import type { DirectiveUse, RouteEntry } from "../content/types.js";
import { isValidAttributeValue } from "../directives/attributes.js";
import type { DirectiveSchema } from "../directives/schema.js";
import type { PluginManifest } from "../plugins/manifest.js";
import {
    pluginSettingsKey,
    resolvePluginSettings,
} from "../plugins/settings.js";
import type {
    SettingDefinitions,
    SettingValues,
} from "../settings/definitions.js";
import { resolveSettings, themeSettingOwner } from "../settings/resolve.js";
import type { ThemeManifest } from "../themes/manifest.js";
import type { FindingLocation } from "./rules.js";
import {
    assetReferencesOutsideContent,
    loadSiteFiles,
    routeDirectory,
    sitePath,
    type SiteFiles,
} from "./siteFiles.js";
import { contentElements, stringProp, type ContentElement } from "./walk.js";

export const configFileName = "nefantaris.json";

export type LoadedSite = {
    siteDir: string;
    config: SiteConfig;
    manifest: ThemeManifest;
    content: SiteContent;
    plugins: PluginManifest[];
    blocks: SiteBlocks;
};

export type CheckedPage = {
    file: string;
    route: RouteEntry;
    elements: ContentElement[];
    directiveUses: DirectiveUse[];
};

export type ReferenceKind = "link" | "image";

export type Reference = {
    kind: ReferenceKind;
    value: string;
    basePath: string;
    location: FindingLocation;
};

export type CheckContext = {
    siteDir: string;
    config: SiteConfig;
    manifest: ThemeManifest;
    plugins: PluginManifest[];
    blocks: SiteBlocks;
    routes: RouteEntry[];
    pages: CheckedPage[];
    routePaths: Set<string>;
    references: Reference[];
    files: SiteFiles;
    assetReferencesOutsideContent: string[];
};

const rootPath = "/";

const checkedPages = (siteDir: string, routes: RouteEntry[]): CheckedPage[] =>
    routes.flatMap((route) =>
        route.sourceFile === undefined
            ? []
            : [
                  {
                      file: sitePath(siteDir, route.sourceFile),
                      route,
                      elements: contentElements(route.body),
                      directiveUses: route.directiveUses ?? [],
                  },
              ]
    );

const navReferences = (items: NavItem[], keyPrefix: string): Reference[] =>
    items.flatMap((item, index): Reference[] => {
        const key = `${keyPrefix}[${String(index)}]`;
        return [
            {
                kind: "link",
                value: item.href,
                basePath: rootPath,
                location: { file: configFileName, key: `${key}.href` },
            },
            ...navReferences(item.children ?? [], `${key}.children`),
        ];
    });

const referenceAttributes = new Map<
    string,
    { kind: ReferenceKind; attribute: string }
>([
    ["a", { kind: "link", attribute: "href" }],
    ["img", { kind: "image", attribute: "src" }],
]);

const elementReferences = (
    element: ContentElement,
    page: CheckedPage
): Reference[] => {
    const reference = referenceAttributes.get(element.tag);
    const value =
        reference === undefined
            ? undefined
            : stringProp(element.props, reference.attribute);
    if (reference === undefined || value === undefined) {
        return [];
    }
    return [
        {
            kind: reference.kind,
            value,
            basePath: routeDirectory(page.route.path),
            location: { file: page.file },
        },
    ];
};

const attributeReferenceKinds = new Map<string, ReferenceKind>([
    ["url", "link"],
    ["image", "image"],
]);

export const directiveSchemaFor = (
    blocks: SiteBlocks,
    name: string
): DirectiveSchema | undefined =>
    Object.hasOwn(blocks.schemas, name) ? blocks.schemas[name] : undefined;

const directiveReferences = (
    page: CheckedPage,
    blocks: SiteBlocks
): Reference[] =>
    page.directiveUses.flatMap((use) => {
        const schema = directiveSchemaFor(blocks, use.name);
        if (schema === undefined) {
            return [];
        }
        return Object.entries(schema.attributes).flatMap(
            ([name, attribute]): Reference[] => {
                const kind = attributeReferenceKinds.get(attribute.type);
                const value = Object.hasOwn(use.attributes, name)
                    ? use.attributes[name]
                    : undefined;
                if (
                    kind === undefined ||
                    value === undefined ||
                    !isValidAttributeValue(attribute, value)
                ) {
                    return [];
                }
                return [
                    {
                        kind,
                        value,
                        basePath: routeDirectory(page.route.path),
                        location: { file: page.file, line: use.line },
                    },
                ];
            }
        );
    });

const pageReferences = (page: CheckedPage, blocks: SiteBlocks): Reference[] => {
    const { image } = page.route.meta;
    const frontmatterImage: Reference[] =
        image === undefined
            ? []
            : [
                  {
                      kind: "image",
                      value: image,
                      basePath: rootPath,
                      location: { file: page.file, key: "image" },
                  },
              ];
    return [
        ...frontmatterImage,
        ...page.elements.flatMap((element) => elementReferences(element, page)),
        ...directiveReferences(page, blocks),
    ];
};

const siteImageReferences = (config: SiteConfig): Reference[] =>
    config.image === undefined
        ? []
        : [
              {
                  kind: "image",
                  value: config.image,
                  basePath: rootPath,
                  location: { file: configFileName, key: "image" },
              },
          ];

const imageSettingReferences = (
    definitions: SettingDefinitions,
    values: SettingValues,
    keyPrefix: string
): Reference[] =>
    Object.entries(definitions).flatMap(([name, definition]): Reference[] => {
        const value = values[name];
        return definition.type === "image" && typeof value === "string"
            ? [
                  {
                      kind: "image",
                      value,
                      basePath: rootPath,
                      location: {
                          file: configFileName,
                          key: `${keyPrefix}.${name}`,
                      },
                  },
              ]
            : [];
    });

const settingImageReferences = (
    config: SiteConfig,
    manifest: ThemeManifest,
    plugins: PluginManifest[]
): Reference[] => {
    const owner = themeSettingOwner(manifest.name);
    const themeValues = resolveSettings(
        manifest.settings,
        config.themeSettings,
        owner
    ).values;
    const pluginValues = resolvePluginSettings(config, plugins).values;
    return [
        ...imageSettingReferences(manifest.settings, themeValues, owner.key),
        ...plugins.flatMap((plugin) =>
            imageSettingReferences(
                plugin.settings,
                pluginValues[plugin.name] ?? {},
                pluginSettingsKey(config, plugin.name)
            )
        ),
    ];
};

export const checkContext = async ({
    siteDir,
    config,
    manifest,
    content,
    plugins,
    blocks,
}: LoadedSite): Promise<CheckContext> => {
    const pages = checkedPages(siteDir, content.routes);
    return {
        siteDir,
        config,
        manifest,
        plugins,
        blocks,
        routes: content.routes,
        pages,
        routePaths: new Set(content.routes.map((route) => route.path)),
        references: [
            ...siteImageReferences(config),
            ...settingImageReferences(config, manifest, plugins),
            ...navReferences(config.nav, "nav"),
            ...pages.flatMap((page) => pageReferences(page, blocks)),
        ],
        files: await loadSiteFiles(siteDir, config.url),
        assetReferencesOutsideContent: await assetReferencesOutsideContent(
            siteDir,
            manifest.themeDir
        ),
    };
};
