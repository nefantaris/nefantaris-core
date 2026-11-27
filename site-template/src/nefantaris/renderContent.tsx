import type { ReactNode } from "react";
import { createElement } from "react";
import { Link } from "wouter";
import type {
    ContentNode,
    DirectiveComponents,
    DirectiveImage,
    PluginSettings,
    ThemeSettings,
} from "./types";

const voidTags = new Set(["img", "hr", "br", "input"]);

const tableScrollRegionLabel = "Table";

const noImages: DirectiveImage[] = [];

const noPluginSettings: PluginSettings = {};

const isRouteHref = (href: string): boolean =>
    href.startsWith("/") && !href.startsWith("/assets/");

type RenderContext = {
    directives: DirectiveComponents;
    settings: ThemeSettings;
    pluginSettingsByBlock: Record<string, PluginSettings>;
};

const renderNode = (
    node: ContentNode,
    key: number,
    context: RenderContext
): ReactNode => {
    if (node.kind === "text") {
        return node.value;
    }
    if (node.kind === "directive") {
        const Directive = context.directives[node.name];
        if (!Directive) {
            throw new Error(
                `Unknown directive ":::${node.name}". Neither the theme nor an enabled plugin provides a block named "${node.name}".`
            );
        }
        return (
            <Directive
                key={key}
                directive={node.name}
                attributes={node.attributes}
                images={node.images ?? noImages}
                settings={context.settings}
                pluginSettings={
                    context.pluginSettingsByBlock[node.name] ?? noPluginSettings
                }
                {...node.props}
            >
                {renderChildren(node.children, context)}
            </Directive>
        );
    }
    if (node.tag === "a") {
        const { href, ...anchorProps } = node.props;
        if (typeof href === "string" && isRouteHref(href)) {
            return (
                <Link key={key} href={href} {...anchorProps}>
                    {renderChildren(node.children, context)}
                </Link>
            );
        }
        if (typeof href === "string") {
            return (
                <a
                    key={key}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    {...anchorProps}
                >
                    {renderChildren(node.children, context)}
                </a>
            );
        }
    }
    if (node.tag === "table") {
        return (
            <div
                key={key}
                data-table-scroll=""
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                role="region"
                aria-label={tableScrollRegionLabel}
            >
                {createElement(
                    node.tag,
                    node.props,
                    renderChildren(node.children, context)
                )}
            </div>
        );
    }
    if (voidTags.has(node.tag)) {
        return createElement(node.tag, { key, ...node.props });
    }
    return createElement(
        node.tag,
        { key, ...node.props },
        renderChildren(node.children, context)
    );
};

const renderChildren = (
    nodes: ContentNode[],
    context: RenderContext
): ReactNode[] => nodes.map((node, index) => renderNode(node, index, context));

export const renderContent = (
    nodes: ContentNode[],
    directives: DirectiveComponents,
    settings: ThemeSettings,
    pluginSettingsByBlock: Record<string, PluginSettings>
): ReactNode =>
    renderChildren(nodes, { directives, settings, pluginSettingsByBlock });
