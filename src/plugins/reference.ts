import { assertKnownKeys } from "../manifest.js";
import { isJsonObject } from "../narrow.js";
import { NefantarisError } from "../NefantarisError.js";
import {
    manifestLabels,
    sourceConfigEntry,
    sourceReferenceFrom,
    type SourceConfigEntry,
    type SourceReference,
    type SourceReferenceLabels,
} from "../sources/reference.js";

export type PluginReference =
    { kind: "named"; name: string } | ({ name: string } & SourceReference);

export type PluginRequirement = Exclude<PluginReference, { kind: "local" }>;

export type PluginConfigEntry =
    | string
    | ({ name: string } & SourceConfigEntry)
    | {
          name: string;
          source?: string;
          version?: string;
          settings?: Record<string, unknown>;
      };

export type SitePlugins = {
    references: PluginReference[];
    settings: Record<string, Record<string, unknown>>;
};

type EntryRules = {
    keys: string[];
    isSourceRequired: boolean;
    shape: string;
};

type PluginEntry = {
    reference: PluginReference;
    settings: Record<string, unknown> | undefined;
};

const referenceKeys = ["name", "source", "version"];

const requirementRules: EntryRules = {
    keys: referenceKeys,
    isSourceRequired: true,
    shape: 'a plugin name or an object with "name", "source", and "version"',
};

const sitePluginRules: EntryRules = {
    keys: [...referenceKeys, "settings"],
    isSourceRequired: false,
    shape: 'a plugin name or an object with "name" and any of "source", "version", and "settings"',
};

export const pluginReferenceFrom = (
    name: string,
    source: string,
    version: string | undefined,
    labels: SourceReferenceLabels
): PluginReference => ({
    name,
    ...sourceReferenceFrom(source, version, labels),
});

const readEntrySettings = (
    value: Record<string, unknown>,
    key: string,
    manifestPath: string
): Record<string, unknown> | undefined => {
    const { settings } = value;
    if (settings === undefined) {
        return undefined;
    }
    if (!isJsonObject(settings)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.settings" must be an object mapping setting names to values`
        );
    }
    return settings;
};

const readObjectReference = (
    value: Record<string, unknown>,
    key: string,
    manifestPath: string,
    rules: EntryRules
): PluginReference => {
    assertKnownKeys(value, key, rules.keys, manifestPath);
    const { name, source, version } = value;
    if (typeof name !== "string" || name === "") {
        throw new NefantarisError(
            `${manifestPath}: "${key}.name" must be a non-empty string`
        );
    }
    if (source === undefined && !rules.isSourceRequired) {
        if (version !== undefined) {
            throw new NefantarisError(
                `${manifestPath}: "${key}.version" needs "${key}.source" — pin a version together with the git URL the plugin is fetched from`
            );
        }
        return { kind: "named", name };
    }
    if (typeof source !== "string" || source === "") {
        throw new NefantarisError(
            `${manifestPath}: "${key}.source" must be a non-empty string`
        );
    }
    if (
        version !== undefined &&
        (typeof version !== "string" || version === "")
    ) {
        throw new NefantarisError(
            `${manifestPath}: "${key}.version" must be a non-empty string`
        );
    }
    return pluginReferenceFrom(
        name,
        source,
        version,
        manifestLabels(key, manifestPath)
    );
};

const readPluginEntry = (
    value: unknown,
    key: string,
    manifestPath: string,
    rules: EntryRules
): PluginEntry => {
    if (typeof value === "string" && value !== "") {
        return {
            reference: { kind: "named", name: value },
            settings: undefined,
        };
    }
    if (isJsonObject(value)) {
        return {
            reference: readObjectReference(value, key, manifestPath, rules),
            settings: readEntrySettings(value, key, manifestPath),
        };
    }
    throw new NefantarisError(
        `${manifestPath}: "${key}" must be ${rules.shape}`
    );
};

const readPluginEntries = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string,
    rules: EntryRules
): PluginEntry[] => {
    const value = source[key];
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new NefantarisError(
            `${manifestPath}: "${key}" must be an array, each entry ${rules.shape}`
        );
    }
    const seen = new Set<string>();
    return value.map((entry: unknown, index) => {
        const entryKey = `${key}[${String(index)}]`;
        const read = readPluginEntry(entry, entryKey, manifestPath, rules);
        const { name } = read.reference;
        if (seen.has(name)) {
            throw new NefantarisError(
                `${manifestPath}: "${entryKey}" lists "${name}" again — each plugin appears in "${key}" once`
            );
        }
        seen.add(name);
        return read;
    });
};

export const readPluginReferences = (
    source: Record<string, unknown>,
    key: string,
    manifestPath: string
): PluginReference[] =>
    readPluginEntries(source, key, manifestPath, requirementRules).map(
        (entry) => entry.reference
    );

export const readSitePlugins = (
    source: Record<string, unknown>,
    configPath: string
): SitePlugins => {
    const entries = readPluginEntries(
        source,
        "plugins",
        configPath,
        sitePluginRules
    );
    return {
        references: entries.map((entry) => entry.reference),
        settings: Object.fromEntries(
            entries.flatMap(({ reference, settings }) =>
                settings === undefined ? [] : [[reference.name, settings]]
            )
        ),
    };
};

export const pluginNames = (references: PluginReference[]): string[] =>
    references.map((reference) => reference.name);

export const pluginConfigEntry = (
    reference: PluginReference
): PluginConfigEntry =>
    reference.kind === "named"
        ? reference.name
        : { name: reference.name, ...sourceConfigEntry(reference) };
