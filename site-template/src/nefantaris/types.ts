import type { ComponentType, PropsWithChildren } from "react";
import type { ThemeSettings } from "./themeSettings";

export type { ThemeSettings };

export type SiteMeta = { name: string; url?: string; image?: string };

export type NavItem = {
    label: string;
    href: string;
    children?: NavItem[];
};

export type PageMeta = {
    title: string;
    description?: string;
    date?: string;
    slug?: string;
    draft?: boolean;
    template?: string;
    order?: number;
    image?: string;
};

export type PostSummary = {
    route: string;
    title: string;
    description?: string;
    date: string;
};

export type ElementProps = Record<string, string | boolean>;

export type DirectiveAttributes = Record<string, string>;

export type DirectiveImage = {
    src: string;
    alt: string;
    title: string | null;
};

export type ContentNode =
    | { kind: "text"; value: string }
    | {
          kind: "element";
          tag: string;
          props: ElementProps;
          children: ContentNode[];
      }
    | {
          kind: "directive";
          name: string;
          attributes: DirectiveAttributes;
          children: ContentNode[];
          images?: DirectiveImage[];
          props?: ElementProps;
      };

export type RouteEntry = {
    path: string;
    template: string;
    meta: PageMeta;
    body: ContentNode[];
};

export type RouteSummary = {
    path: string;
    title: string;
    description?: string;
    template: string;
    order?: number;
};

export type Mode = "light" | "dark";

export type ModeDefault = Mode | "system";

export type ModeSettings = { available: Mode[]; default: ModeDefault };

export type ModeState = {
    available: Mode[];
    current: Mode;
    set: (mode: Mode) => void;
};

export type LayoutProps = PropsWithChildren<{
    site: SiteMeta;
    nav: NavItem[];
    routes: RouteSummary[];
    currentPath: string;
    template: string | undefined;
    modes: ModeState;
    settings: ThemeSettings;
}>;

export type TemplateProps = PropsWithChildren<{
    site: SiteMeta;
    meta: PageMeta;
    posts: PostSummary[];
    routes: RouteSummary[];
    settings: ThemeSettings;
}>;

export type NotFoundProps = { site: SiteMeta; settings: ThemeSettings };

export type PluginSettingValue =
    string | boolean | null | { light: string; dark: string };

export type PluginSettings = Record<string, PluginSettingValue>;

export type DirectiveProps = PropsWithChildren<{
    directive: string;
    attributes: DirectiveAttributes;
    images: DirectiveImage[];
    settings: ThemeSettings;
    pluginSettings: PluginSettings;
}>;

export type DirectiveComponents = Record<string, ComponentType<DirectiveProps>>;

export type Theme = {
    Layout: ComponentType<LayoutProps>;
    templates: Record<string, ComponentType<TemplateProps>>;
    notFound: ComponentType<NotFoundProps>;
    directives: DirectiveComponents;
};
