import { startErrorReporting } from "./errors.ts";
import { isRecord, isStringRecord } from "./narrow.ts";
import { routeSources } from "./sources.ts";

type IncomingMessage =
    | { type: "nefantaris:ping" }
    | { type: "nefantaris:select-mode"; active: boolean }
    | { type: "nefantaris:highlight"; selector: string | null }
    | { type: "nefantaris:inspect-selector"; selector: string };

type OverlayKind = "highlight" | "selected" | "hover";

type ElementBox = {
    x: number;
    y: number;
    width: number;
    height: number;
};

const protocol = 1;
const messagePrefix = "nefantaris:";
const contentPart = "content";
const lineAttribute = "data-nef-line";
const lineSelector = `[${lineAttribute}]`;
const fiberKeyPrefix = "__reactFiber$";
const overlayHostName = "nefantaris-editor-overlay";
const labelHeight = 22;
const blockedPointerEvents = ["click", "auxclick", "dblclick", "dragstart"];
const inspectedProperties = [
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "line-height",
    "letter-spacing",
    "text-transform",
    "text-align",
    "text-decoration-line",
    "color",
    "background-color",
    "background-image",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "width",
    "max-width",
    "height",
    "display",
    "row-gap",
    "column-gap",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-style",
    "border-right-style",
    "border-bottom-style",
    "border-left-style",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "opacity",
    "box-shadow",
];

const overlayStyles = `
.box {
    position: fixed;
    box-sizing: border-box;
    pointer-events: none;
    border: 2px solid #2563eb;
}
.highlight {
    border-style: dashed;
    background: rgb(37 99 235 / 0.08);
}
.selected {
    background: rgb(37 99 235 / 0.12);
}
.label {
    position: absolute;
    left: -2px;
    bottom: 100%;
    padding: 0 6px;
    border-radius: 4px;
    background: #2563eb;
    color: #ffffff;
    font: 12px/22px system-ui, sans-serif;
    white-space: nowrap;
}
.label.below {
    top: 100%;
    bottom: auto;
}
`;

const isFramed = globalThis.parent !== globalThis.self;

let sources: Record<string, string> = routeSources;
let lastRoute = "";
let isSelecting = false;
let hovered: Element | null = null;
let selected: Element | null = null;
let highlightSelector: string | null = null;
let overlayRoot: ShadowRoot | null = null;
let overlayHost: HTMLElement | null = null;
let isRenderScheduled = false;
let reportedWidth = 0;

const post = (type: string, payload: Record<string, unknown>): void => {
    globalThis.parent.postMessage(
        { type: `${messagePrefix}${type}`, protocol, ...payload },
        "*"
    );
};

const currentRoute = (): string => {
    const { pathname } = globalThis.location;
    return pathname.length > 1 && pathname.endsWith("/")
        ? pathname.slice(0, -1)
        : pathname;
};

const routePayload = (): Record<string, unknown> => {
    const route = currentRoute();
    return { route, file: sources[route] ?? null };
};

const datasetOf = (element: Element): DOMStringMap | undefined =>
    element instanceof HTMLElement || element instanceof SVGElement
        ? element.dataset
        : undefined;

const partOf = (element: Element): string | undefined => {
    const part = datasetOf(element)?.part;
    return part === "" ? undefined : part;
};

const partChain = (element: Element): string[] => {
    const parts: string[] = [];
    for (
        let current: Element | null = element;
        current !== null;
        current = current.parentElement
    ) {
        const part = partOf(current);
        if (part !== undefined) {
            parts.push(part);
        }
    }
    return parts.toReversed();
};

const partSelector = (part: string): string =>
    `[data-part="${CSS.escape(part)}"]`;

const isInContent = (element: Element): boolean =>
    element.closest(partSelector(contentPart)) !== null;

const fiberOf = (element: Element): unknown => {
    const key = Object.keys(element).find((name) =>
        name.startsWith(fiberKeyPrefix)
    );
    return key === undefined ? undefined : Reflect.get(element, key);
};

const renderedLineOf = (element: Element): string | undefined => {
    for (let fiber = fiberOf(element); isRecord(fiber); fiber = fiber.return) {
        const props = fiber.memoizedProps;
        const line = isRecord(props) ? props[lineAttribute] : undefined;
        if (typeof line === "string") {
            return line;
        }
    }
    return undefined;
};

const markedLineOf = (
    element: Element,
    inContent: boolean
): string | undefined => {
    const marked =
        element.closest(lineSelector) ??
        (inContent ? element.querySelector(lineSelector) : null);
    return marked === null ? undefined : datasetOf(marked)?.nefLine;
};

const sourceLineOf = (element: Element, inContent: boolean): number | null => {
    const line = renderedLineOf(element) ?? markedLineOf(element, inContent);
    return line === undefined ? null : Number(line);
};

const suggestedSelectors = (element: Element, parts: string[]): string[] => {
    const tag = element.localName;
    const ownPart = partOf(element);
    const enclosingParts = (
        ownPart === undefined ? parts : parts.slice(0, -1)
    ).toReversed();
    return [
        ...new Set([
            ...(ownPart === undefined ? [] : [partSelector(ownPart)]),
            ...enclosingParts.map((part) => `${partSelector(part)} ${tag}`),
            tag,
        ]),
    ];
};

const boxOf = (element: Element): ElementBox => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
};

const computedStyles = (element: Element): Record<string, string> => {
    const computed = getComputedStyle(element);
    return Object.fromEntries(
        inspectedProperties.map((property) => [
            property,
            computed.getPropertyValue(property),
        ])
    );
};

const isRendered = (element: Element): boolean =>
    element.checkVisibility({ visibilityProperty: true });

const selectionPayload = (element: Element): Record<string, unknown> => {
    const parts = partChain(element);
    const inContent = isInContent(element);
    return {
        ...routePayload(),
        line: sourceLineOf(element, inContent),
        tag: element.localName,
        parts,
        inContent,
        selectors: suggestedSelectors(element, parts),
        viewportWidth: globalThis.innerWidth,
        rect: boxOf(element),
        styles: computedStyles(element),
    };
};

const matchingElements = (selector: string): Element[] | null => {
    try {
        return [...document.querySelectorAll(selector)];
    } catch {
        return null;
    }
};

const matchSummary = (matches: Element[] | null): Record<string, unknown> => ({
    count: matches?.length ?? 0,
    valid: matches !== null,
    visible: matches?.filter(isRendered).length ?? 0,
});

const overlayLabel = (element: Element): string => {
    const innermostPart = partChain(element).at(-1);
    return innermostPart === undefined
        ? element.localName
        : `${element.localName} · ${innermostPart}`;
};

const overlayBox = (element: Element, kind: OverlayKind): HTMLElement => {
    const { x, y, width, height } = boxOf(element);
    const box = document.createElement("div");
    box.className = `box ${kind}`;
    box.style.left = `${String(x)}px`;
    box.style.top = `${String(y)}px`;
    box.style.width = `${String(width)}px`;
    box.style.height = `${String(height)}px`;
    if (kind === "hover") {
        const label = document.createElement("span");
        label.className = y < labelHeight ? "label below" : "label";
        label.textContent = overlayLabel(element);
        box.append(label);
    }
    return box;
};

const overlayLayer = (): ShadowRoot => {
    if (overlayRoot !== null && overlayHost?.isConnected === true) {
        return overlayRoot;
    }
    const host = document.createElement(overlayHostName);
    host.style.cssText =
        "position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";
    overlayRoot = host.attachShadow({ mode: "open" });
    overlayHost = host;
    document.documentElement.append(host);
    return overlayRoot;
};

const removeOverlay = (): void => {
    overlayHost?.remove();
    overlayHost = null;
    overlayRoot = null;
};

const shown = (element: Element | null): Element[] =>
    element !== null && isRendered(element) ? [element] : [];

const render = (): void => {
    isRenderScheduled = false;
    const highlighted =
        highlightSelector === null
            ? []
            : (matchingElements(highlightSelector) ?? []);
    const boxes = [
        ...highlighted
            .filter(isRendered)
            .map((element) => overlayBox(element, "highlight")),
        ...shown(selected).map((element) => overlayBox(element, "selected")),
        ...(isSelecting ? shown(hovered) : []).map((element) =>
            overlayBox(element, "hover")
        ),
    ];
    if (boxes.length === 0) {
        removeOverlay();
        return;
    }
    const style = document.createElement("style");
    style.textContent = overlayStyles;
    overlayLayer().replaceChildren(style, ...boxes);
};

const scheduleRender = (): void => {
    if (isRenderScheduled) {
        return;
    }
    isRenderScheduled = true;
    requestAnimationFrame(render);
};

const announceRoute = (): void => {
    const route = currentRoute();
    if (route === lastRoute) {
        return;
    }
    lastRoute = route;
    post("route", routePayload());
    scheduleRender();
};

const changeSelectMode = (active: boolean): void => {
    isSelecting = active;
    hovered = null;
    selected = null;
    post("select-mode", { active });
    scheduleRender();
};

const reportHighlight = (selector: string | null): void => {
    post("highlighted", {
        selector,
        ...matchSummary(selector === null ? [] : matchingElements(selector)),
    });
};

const highlight = (selector: string | null): void => {
    highlightSelector = selector;
    reportHighlight(selector);
    scheduleRender();
};

const inspectSelector = (selector: string): void => {
    const matches = matchingElements(selector);
    const firstMatch = matches?.[0];
    post("inspected", {
        selector,
        ...matchSummary(matches),
        styles: firstMatch === undefined ? null : computedStyles(firstMatch),
        viewportWidth: globalThis.innerWidth,
    });
};

const onResize = (): void => {
    scheduleRender();
    if (globalThis.innerWidth === reportedWidth) {
        return;
    }
    reportedWidth = globalThis.innerWidth;
    post("viewport", { viewportWidth: reportedWidth });
    if (highlightSelector !== null) {
        reportHighlight(highlightSelector);
    }
};

const incomingMessage = (data: unknown): IncomingMessage | null => {
    if (!isRecord(data) || data.protocol !== protocol) {
        return null;
    }
    if (data.type === "nefantaris:ping") {
        return { type: "nefantaris:ping" };
    }
    if (
        data.type === "nefantaris:select-mode" &&
        typeof data.active === "boolean"
    ) {
        return { type: "nefantaris:select-mode", active: data.active };
    }
    if (
        data.type === "nefantaris:highlight" &&
        (typeof data.selector === "string" || data.selector === null)
    ) {
        return { type: "nefantaris:highlight", selector: data.selector };
    }
    if (
        data.type === "nefantaris:inspect-selector" &&
        typeof data.selector === "string"
    ) {
        return { type: "nefantaris:inspect-selector", selector: data.selector };
    }
    return null;
};

const onMessage = (event: MessageEvent): void => {
    if (event.source !== globalThis.parent) {
        return;
    }
    const message = incomingMessage(event.data);
    if (message?.type === "nefantaris:ping") {
        post("ready", {
            ...routePayload(),
            viewportWidth: globalThis.innerWidth,
        });
    } else if (message?.type === "nefantaris:select-mode") {
        changeSelectMode(message.active);
    } else if (message?.type === "nefantaris:highlight") {
        highlight(message.selector);
    } else if (message?.type === "nefantaris:inspect-selector") {
        inspectSelector(message.selector);
    }
};

const onPointerMove = (event: PointerEvent): void => {
    if (!isSelecting || !(event.target instanceof Element)) {
        return;
    }
    hovered = event.target;
    scheduleRender();
};

const onPointerOut = (event: PointerEvent): void => {
    if (isSelecting && event.relatedTarget === null) {
        hovered = null;
        scheduleRender();
    }
};

const onBlockedPointerEvent = (event: Event): void => {
    if (!isSelecting) {
        return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click" && event.target instanceof Element) {
        selected = event.target;
        post("selected", selectionPayload(event.target));
        scheduleRender();
    }
};

const onKeyDown = (event: KeyboardEvent): void => {
    if (isSelecting && event.key === "Escape") {
        event.preventDefault();
        changeSelectMode(false);
    }
};

const followHistory = (): void => {
    const { history } = globalThis;
    const pushState = history.pushState.bind(history);
    const replaceState = history.replaceState.bind(history);
    history.pushState = (...args: Parameters<History["pushState"]>) => {
        pushState(...args);
        announceRoute();
    };
    history.replaceState = (...args: Parameters<History["replaceState"]>) => {
        replaceState(...args);
        announceRoute();
    };
    globalThis.addEventListener("popstate", announceRoute);
};

const startBridge = (): void => {
    lastRoute = currentRoute();
    reportedWidth = globalThis.innerWidth;
    followHistory();
    globalThis.addEventListener("message", onMessage);
    globalThis.addEventListener("pointermove", onPointerMove, {
        capture: true,
        passive: true,
    });
    document.addEventListener("pointerout", onPointerOut, { capture: true });
    for (const type of blockedPointerEvents) {
        globalThis.addEventListener(type, onBlockedPointerEvent, {
            capture: true,
        });
    }
    globalThis.addEventListener("keydown", onKeyDown, { capture: true });
    globalThis.addEventListener("scroll", scheduleRender, {
        capture: true,
        passive: true,
    });
    globalThis.addEventListener("resize", onResize);
    new MutationObserver(scheduleRender).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
    });
    startErrorReporting(post);
    post("ready", { ...routePayload(), viewportWidth: reportedWidth });
};

if (isFramed) {
    startBridge();
}

if (import.meta.hot) {
    import.meta.hot.accept("./sources.ts", (module) => {
        const next: unknown = module?.routeSources;
        if (isStringRecord(next)) {
            sources = next;
        }
    });
}
