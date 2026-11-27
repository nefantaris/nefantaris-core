import type { DirectiveAttributes } from "../directives/attributes.js";

export type SiteMeta = { name: string; url?: string; image?: string };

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

export type ContentOptions = {
    sourceLines: boolean;
};

export const publishedContent: ContentOptions = { sourceLines: false };

export const sourceLineAttribute = "data-nef-line";

export type DirectiveUse = {
    name: string;
    attributes: DirectiveAttributes;
    line?: number;
    hasNonImageBody?: boolean;
    hasText?: boolean;
};

export type RouteEntry = {
    path: string;
    template: string;
    meta: PageMeta;
    body: ContentNode[];
    sourceFile?: string;
    directiveUses?: DirectiveUse[];
};
