import type {
    AlignType,
    Definition,
    FootnoteDefinition,
    List,
    ListItem,
    Nodes,
    PhrasingContent,
    Root,
    RootContent,
    Table,
    TableRow,
} from "mdast";
import type { ContainerDirective, LeafDirective } from "mdast-util-directive";
import remarkDirective from "remark-directive";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { parse as parseYaml, YAMLError } from "yaml";
import {
    renderedAttributes,
    type DirectiveAttributes,
} from "../directives/attributes.js";
import type { DirectiveSchemas } from "../directives/schema.js";
import { NefantarisError } from "../NefantarisError.js";
import { isRecord } from "../narrow.js";
import {
    publishedContent,
    sourceLineAttribute,
    type ContentNode,
    type ContentOptions,
    type DirectiveImage,
    type DirectiveUse,
    type ElementProps,
} from "./types.js";

export type ParsedMarkdown = {
    frontmatter: Record<string, unknown>;
    body: ContentNode[];
    directiveUses: DirectiveUse[];
};

type FootnoteUsage = {
    definition: FootnoteDefinition;
    number: number;
    referenceCount: number;
};

type FootnoteBody = {
    usage: FootnoteUsage;
    blocks: ContentNode[];
};

type ReferenceTargets = {
    definitions: Map<string, Definition>;
    footnoteDefinitions: Map<string, FootnoteDefinition>;
};

type ConversionContext = ReferenceTargets & {
    filePath: string;
    footnoteUsage: FootnoteUsage[];
    directiveSchemas: DirectiveSchemas;
    directiveUses: DirectiveUse[];
    sourceLines: boolean;
};

type ImageList = {
    images: DirectiveImage[];
    hasNonImageBody: boolean;
};

const footnotesLabelId = "footnotes-label";
const footnotesHeading = "Footnotes";
const backReferenceSymbol = "↩";
const taskCheckboxLabel = "Task";

const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter)
    .use(remarkGfm)
    .use(remarkDirective);

const parseFrontmatterYaml = (source: string, filePath: string): unknown => {
    try {
        return parseYaml(source);
    } catch (error) {
        if (!(error instanceof YAMLError)) {
            throw error;
        }
        const [reason] = error.message.split("\n");
        throw new NefantarisError(
            `${filePath}: frontmatter is not valid YAML (${reason.replace(/:$/, "")})`
        );
    }
};

const extractFrontmatter = (
    tree: Root,
    filePath: string
): Record<string, unknown> => {
    const [first] = tree.children;
    if (!first || first.type !== "yaml") {
        throw new NefantarisError(`${filePath}: missing YAML frontmatter`);
    }
    const parsed = parseFrontmatterYaml(first.value, filePath);
    if (!isRecord(parsed)) {
        throw new NefantarisError(
            `${filePath}: frontmatter must be a YAML mapping`
        );
    }
    return parsed;
};

const collectReferenceTargets = (tree: Root): ReferenceTargets => {
    const targets: ReferenceTargets = {
        definitions: new Map(),
        footnoteDefinitions: new Map(),
    };
    const visit = (nodes: RootContent[]): void => {
        for (const node of nodes) {
            if (node.type === "definition") {
                targets.definitions.set(node.identifier, node);
            }
            if (node.type === "footnoteDefinition") {
                targets.footnoteDefinitions.set(node.identifier, node);
            }
            if ("children" in node) {
                visit(node.children);
            }
        }
    };
    visit(tree.children);
    return targets;
};

const element = (
    tag: string,
    props: ElementProps,
    children: ContentNode[]
): ContentNode => ({ kind: "element", tag, props, children });

const text = (value: string): ContentNode => ({ kind: "text", value });

const sourceLineProps = (
    node: Nodes,
    context: ConversionContext
): ElementProps => {
    const line = node.position?.start.line;
    return context.sourceLines && line !== undefined
        ? { [sourceLineAttribute]: String(line) }
        : {};
};

const linkProps = (
    url: string,
    title: string | null | undefined
): ElementProps => (title ? { href: url, title } : { href: url });

const imageProps = (
    url: string,
    alt: string | null | undefined,
    title: string | null | undefined
): ElementProps => {
    const props: ElementProps = { src: url, alt: alt ?? "" };
    if (title) {
        props.title = title;
    }
    return props;
};

const isTaskItem = (item: ListItem): boolean =>
    typeof item.checked === "boolean";

const listProps = (node: List): ElementProps => {
    const props: ElementProps = {};
    if (
        node.ordered === true &&
        typeof node.start === "number" &&
        node.start !== 1
    ) {
        props.start = String(node.start);
    }
    if (node.children.some(isTaskItem)) {
        props["data-task-list"] = "";
    }
    return props;
};

const alignProps = (
    align: AlignType[] | null | undefined,
    index: number
): ElementProps => {
    const alignment = align?.[index];
    return alignment ? { "data-align": alignment } : {};
};

const resolveDefinition = (
    identifier: string,
    context: ConversionContext
): Definition => {
    const definition = context.definitions.get(identifier);
    if (!definition) {
        throw new NefantarisError(
            `${context.filePath}: no definition found for reference "${identifier}"`
        );
    }
    return definition;
};

const registerFootnoteReference = (
    identifier: string,
    context: ConversionContext
): FootnoteUsage => {
    const existing = context.footnoteUsage.find(
        (usage) => usage.definition.identifier === identifier
    );
    if (existing) {
        existing.referenceCount += 1;
        return existing;
    }
    const definition = context.footnoteDefinitions.get(identifier);
    if (!definition) {
        throw new NefantarisError(
            `${context.filePath}: no footnote definition found for reference "${identifier}"`
        );
    }
    const usage: FootnoteUsage = {
        definition,
        number: context.footnoteUsage.length + 1,
        referenceCount: 1,
    };
    context.footnoteUsage.push(usage);
    return usage;
};

const occurrenceSuffix = (occurrence: number): string =>
    occurrence === 1 ? "" : `-${String(occurrence)}`;

const footnoteId = (number: number): string => `footnote-${String(number)}`;

const footnoteReferenceId = (number: number, occurrence: number): string =>
    `footnote-ref-${String(number)}${occurrenceSuffix(occurrence)}`;

const footnoteReferenceNode = (
    usage: FootnoteUsage,
    occurrence: number
): ContentNode =>
    element("sup", {}, [
        element(
            "a",
            {
                href: `#${footnoteId(usage.number)}`,
                id: footnoteReferenceId(usage.number, occurrence),
                "data-footnote-ref": "",
                "aria-describedby": footnotesLabelId,
            },
            [text(String(usage.number))]
        ),
    ]);

const backReferenceNode = (
    usage: FootnoteUsage,
    occurrence: number
): ContentNode =>
    element(
        "a",
        {
            href: `#${footnoteReferenceId(usage.number, occurrence)}`,
            "data-footnote-backref": "",
            "aria-label": `Back to reference ${String(usage.number)}${occurrenceSuffix(occurrence)}`,
        },
        [
            text(
                `${backReferenceSymbol}${occurrence === 1 ? "" : String(occurrence)}`
            ),
        ]
    );

const spaced = (nodes: ContentNode[]): ContentNode[] =>
    nodes.flatMap((node, index) => (index === 0 ? [node] : [text(" "), node]));

const withBackReferences = ({ usage, blocks }: FootnoteBody): ContentNode[] => {
    const backReferences = spaced(
        Array.from({ length: usage.referenceCount }, (_, index) =>
            backReferenceNode(usage, index + 1)
        )
    );
    const last = blocks.at(-1);
    if (last === undefined || last.kind !== "element" || last.tag !== "p") {
        return [...blocks, element("p", {}, backReferences)];
    }
    return [
        ...blocks.slice(0, -1),
        element("p", last.props, [
            ...last.children,
            text(" "),
            ...backReferences,
        ]),
    ];
};

const footnotesSection = (context: ConversionContext): ContentNode[] => {
    const bodies: FootnoteBody[] = [];
    for (const usage of context.footnoteUsage) {
        bodies.push({
            usage,
            blocks: convertNodes(usage.definition.children, context),
        });
    }
    if (bodies.length === 0) {
        return [];
    }
    return [
        element("section", { "data-footnotes": "" }, [
            element("h2", { id: footnotesLabelId }, [text(footnotesHeading)]),
            element(
                "ol",
                {},
                bodies.map((body) =>
                    element(
                        "li",
                        { id: footnoteId(body.usage.number) },
                        withBackReferences(body)
                    )
                )
            ),
        ]),
    ];
};

const convertListItem = (
    node: ListItem,
    context: ConversionContext
): ContentNode => {
    const [first] = node.children;
    const blocks =
        node.children.length === 1 &&
        first &&
        first.type === "paragraph" &&
        node.spread !== true
            ? convertNodes(first.children, context)
            : convertNodes(node.children, context);
    const lineProps = sourceLineProps(node, context);
    if (typeof node.checked !== "boolean") {
        return element("li", lineProps, blocks);
    }
    return element("li", { ...lineProps, "data-task-item": "" }, [
        element(
            "input",
            {
                type: "checkbox",
                checked: node.checked,
                disabled: true,
                "aria-label": taskCheckboxLabel,
            },
            []
        ),
        text(" "),
        ...blocks,
    ]);
};

const convertTableRow = (
    row: TableRow,
    isHeader: boolean,
    align: AlignType[] | null | undefined,
    context: ConversionContext
): ContentNode =>
    element(
        "tr",
        sourceLineProps(row, context),
        row.children.map((cell, index) =>
            element(
                isHeader ? "th" : "td",
                isHeader
                    ? { scope: "col", ...alignProps(align, index) }
                    : alignProps(align, index),
                convertNodes(cell.children, context)
            )
        )
    );

const convertTable = (
    node: Table,
    context: ConversionContext
): ContentNode[] => {
    const [headerRow, ...bodyRows] = node.children;
    const sections: ContentNode[] = [];
    if (headerRow) {
        sections.push(
            element("thead", {}, [
                convertTableRow(headerRow, true, node.align, context),
            ])
        );
    }
    if (bodyRows.length > 0) {
        sections.push(
            element(
                "tbody",
                {},
                bodyRows.map((row) =>
                    convertTableRow(row, false, node.align, context)
                )
            )
        );
    }
    return [element("table", sourceLineProps(node, context), sections)];
};

const authoredAttributes = (
    attributes: ContainerDirective["attributes"]
): DirectiveAttributes =>
    Object.fromEntries(
        Object.entries(attributes ?? {}).flatMap(([name, value]) =>
            typeof value === "string" ? [[name, value]] : []
        )
    );

const isBlankText = (node: PhrasingContent): boolean =>
    node.type === "text" && node.value.trim() === "";

const directiveUse = (
    node: ContainerDirective | LeafDirective,
    attributes: DirectiveAttributes
): DirectiveUse => {
    const line = node.position?.start.line;
    const use: DirectiveUse =
        line === undefined
            ? { name: node.name, attributes }
            : { name: node.name, attributes, line };
    if (node.type === "leafDirective") {
        use.hasText = node.children.some((child) => !isBlankText(child));
    }
    return use;
};

const isIgnoredInImageList = (node: PhrasingContent): boolean =>
    node.type === "break" || node.type === "html" || isBlankText(node);

const listedImage = (
    node: PhrasingContent,
    context: ConversionContext
): DirectiveImage[] => {
    if (node.type === "image") {
        return [
            { src: node.url, alt: node.alt ?? "", title: node.title ?? null },
        ];
    }
    if (node.type === "imageReference") {
        const definition = resolveDefinition(node.identifier, context);
        return [
            {
                src: definition.url,
                alt: node.alt ?? "",
                title: definition.title ?? null,
            },
        ];
    }
    return [];
};

const phrasingImageList = (
    nodes: PhrasingContent[],
    context: ConversionContext
): ImageList => {
    const written = nodes.filter((node) => !isIgnoredInImageList(node));
    const images = written.flatMap((node) => listedImage(node, context));
    return { images, hasNonImageBody: images.length < written.length };
};

const directiveImageList = (
    node: ContainerDirective | LeafDirective,
    context: ConversionContext
): ImageList => {
    if (node.type === "leafDirective") {
        return phrasingImageList(node.children, context);
    }
    const lists = node.children
        .filter(
            (child) =>
                child.type !== "definition" &&
                child.type !== "footnoteDefinition" &&
                child.type !== "html"
        )
        .map((child) =>
            child.type === "paragraph"
                ? phrasingImageList(child.children, context)
                : { images: [], hasNonImageBody: true }
        );
    return {
        images: lists.flatMap((list) => list.images),
        hasNonImageBody: lists.some((list) => list.hasNonImageBody),
    };
};

const convertDirective = (
    node: ContainerDirective | LeafDirective,
    context: ConversionContext
): ContentNode => {
    const attributes = authoredAttributes(node.attributes);
    const schema = Object.hasOwn(context.directiveSchemas, node.name)
        ? context.directiveSchemas[node.name]
        : undefined;
    const use = directiveUse(node, attributes);
    context.directiveUses.push(use);
    const rendered: ContentNode = {
        kind: "directive",
        name: node.name,
        attributes: renderedAttributes(schema, attributes),
        children: convertNodes(node.children, context),
    };
    const lineProps = sourceLineProps(node, context);
    if (Object.keys(lineProps).length > 0) {
        rendered.props = lineProps;
    }
    if (schema?.body !== "images") {
        return rendered;
    }
    const { images, hasNonImageBody } = directiveImageList(node, context);
    if (hasNonImageBody) {
        use.hasNonImageBody = true;
    }
    return { ...rendered, images };
};

const convertNode = (
    node: RootContent,
    context: ConversionContext
): ContentNode[] => {
    switch (node.type) {
        case "yaml":
        case "definition":
        case "footnoteDefinition":
        case "html":
            return [];
        case "text":
            return [text(node.value)];
        case "paragraph":
            return [
                element(
                    "p",
                    sourceLineProps(node, context),
                    convertNodes(node.children, context)
                ),
            ];
        case "heading":
            return [
                element(
                    `h${node.depth}`,
                    sourceLineProps(node, context),
                    convertNodes(node.children, context)
                ),
            ];
        case "emphasis":
            return [element("em", {}, convertNodes(node.children, context))];
        case "strong":
            return [
                element("strong", {}, convertNodes(node.children, context)),
            ];
        case "delete":
            return [element("del", {}, convertNodes(node.children, context))];
        case "inlineCode":
            return [element("code", {}, [text(node.value)])];
        case "code":
            return [
                element("pre", sourceLineProps(node, context), [
                    element(
                        "code",
                        node.lang ? { className: `language-${node.lang}` } : {},
                        [text(node.value)]
                    ),
                ]),
            ];
        case "blockquote":
            return [
                element(
                    "blockquote",
                    sourceLineProps(node, context),
                    convertNodes(node.children, context)
                ),
            ];
        case "thematicBreak":
            return [element("hr", sourceLineProps(node, context), [])];
        case "break":
            return [element("br", {}, [])];
        case "list":
            return [
                element(
                    node.ordered === true ? "ol" : "ul",
                    { ...sourceLineProps(node, context), ...listProps(node) },
                    node.children.map((item) => convertListItem(item, context))
                ),
            ];
        case "table":
            return convertTable(node, context);
        case "link":
            return [
                element(
                    "a",
                    linkProps(node.url, node.title),
                    convertNodes(node.children, context)
                ),
            ];
        case "image":
            return [
                element("img", imageProps(node.url, node.alt, node.title), []),
            ];
        case "linkReference": {
            const definition = resolveDefinition(node.identifier, context);
            return [
                element(
                    "a",
                    linkProps(definition.url, definition.title),
                    convertNodes(node.children, context)
                ),
            ];
        }
        case "imageReference": {
            const definition = resolveDefinition(node.identifier, context);
            return [
                element(
                    "img",
                    imageProps(definition.url, node.alt, definition.title),
                    []
                ),
            ];
        }
        case "footnoteReference": {
            const usage = registerFootnoteReference(node.identifier, context);
            return [footnoteReferenceNode(usage, usage.referenceCount)];
        }
        case "containerDirective":
        case "leafDirective":
            return [convertDirective(node, context)];
        case "textDirective":
            return [
                { kind: "text", value: `:${node.name}` },
                ...convertNodes(node.children, context),
            ];
        default:
            throw new NefantarisError(
                `${context.filePath}: unsupported markdown node "${node.type}"`
            );
    }
};

const convertNodes = (
    nodes: RootContent[],
    context: ConversionContext
): ContentNode[] => nodes.flatMap((node) => convertNode(node, context));

export const parseMarkdown = (
    source: string,
    filePath: string,
    directiveSchemas: DirectiveSchemas = {},
    { sourceLines }: ContentOptions = publishedContent
): ParsedMarkdown => {
    const tree = processor.parse(source);
    const frontmatter = extractFrontmatter(tree, filePath);
    const context: ConversionContext = {
        filePath,
        footnoteUsage: [],
        directiveSchemas,
        directiveUses: [],
        sourceLines,
        ...collectReferenceTargets(tree),
    };
    const body = convertNodes(tree.children, context);
    return {
        frontmatter,
        body: [...body, ...footnotesSection(context)],
        directiveUses: context.directiveUses,
    };
};
