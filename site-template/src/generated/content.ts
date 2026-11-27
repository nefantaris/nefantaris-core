import type {
    ModeSettings,
    NavItem,
    PluginSettings,
    PostSummary,
    RouteEntry,
    SiteMeta,
    ThemeSettings,
} from "../nefantaris/types";

export const site: SiteMeta = { name: "Nefantaris" };

export const nav: NavItem[] = [];

export const routes: RouteEntry[] = [];

export const posts: PostSummary[] = [];

export const modeSettings: ModeSettings = {
    available: ["light"],
    default: "light",
};

export const settings: ThemeSettings = {};

export const pluginSettingsByBlock: Record<string, PluginSettings> = {};
