import { basename, join } from "node:path";
import { listFiles } from "../listFiles.js";
import { NefantarisError } from "../NefantarisError.js";

export type RouteSegment =
    | { kind: "static"; value: string }
    | { kind: "param"; name: string }
    | { kind: "rest"; name: string };

export type FunctionRoute = {
    owner: string | null;
    rootDir: string;
    file: string;
    path: string;
    output: string;
    route: string;
    segments: RouteSegment[];
};

const routeExtensions = [".ts", ".js"];
const declarationSuffix = ".d.ts";
const indexName = "index";
const middlewareName = "_middleware";
const paramPattern = /^\[([A-Za-z_$][\w$]*)\]$/;
const restPattern = /^\[\[([A-Za-z_$][\w$]*)\]\]$/;

const routeExtensionOf = (path: string): string | undefined =>
    path.endsWith(declarationSuffix)
        ? undefined
        : routeExtensions.find((extension) => path.endsWith(extension));

const isHiddenPath = (path: string): boolean =>
    path.split("/").some((part) => part.startsWith("."));

const segmentFrom = (part: string): RouteSegment => {
    const rest = restPattern.exec(part);
    if (rest !== null) {
        return { kind: "rest", name: rest[1] };
    }
    const param = paramPattern.exec(part);
    return param === null
        ? { kind: "static", value: part }
        : { kind: "param", name: param[1] };
};

const segmentText = (segment: RouteSegment): string => {
    if (segment.kind === "static") {
        return segment.value;
    }
    return segment.kind === "param" ? `:${segment.name}` : `:${segment.name}*`;
};

const segmentShape = (segment: RouteSegment): string => {
    if (segment.kind === "static") {
        return segment.value;
    }
    return segment.kind === "param" ? ":" : "*";
};

export const routeKey = (route: FunctionRoute): string =>
    route.segments.map(segmentShape).join("/");

type RouteSource = {
    owner: string | null;
    rootDir: string;
    functionsDir: string;
};

const routeFrom = (
    { owner, rootDir, functionsDir }: RouteSource,
    path: string,
    extension: string
): FunctionRoute => {
    const parts = path.slice(0, -extension.length).split("/");
    if (parts.at(-1) === indexName) {
        parts.pop();
    }
    const segments = parts.map(segmentFrom);
    return {
        owner,
        rootDir,
        file: join(functionsDir, ...path.split("/")),
        path,
        output: `${path.slice(0, -extension.length)}.js`,
        route: `/${segments.map(segmentText).join("/")}`,
        segments,
    };
};

export const collectFunctionRoutes = async (
    source: RouteSource,
    skipped: Set<string> = new Set()
): Promise<FunctionRoute[]> => {
    const { owner, functionsDir } = source;
    const routes: FunctionRoute[] = [];
    for (const path of await listFiles(functionsDir)) {
        const extension = routeExtensionOf(path);
        if (
            extension === undefined ||
            isHiddenPath(path) ||
            skipped.has(path)
        ) {
            continue;
        }
        if (basename(path, extension) === middlewareName) {
            if (owner === null) {
                continue;
            }
            throw new NefantarisError(
                `${join(functionsDir, ...path.split("/"))}: plugin "${owner}" provides a _middleware file — a plugin's functions are routes only`
            );
        }
        routes.push(routeFrom(source, path, extension));
    }
    return routes;
};

const segmentRank = (segment: RouteSegment | undefined): number => {
    if (segment?.kind === "rest") {
        return 2;
    }
    return segment?.kind === "param" ? 1 : 0;
};

const compareRoutes = (first: FunctionRoute, second: FunctionRoute): number => {
    if (first.segments.length !== second.segments.length) {
        return second.segments.length - first.segments.length;
    }
    for (let index = 0; index < first.segments.length; index += 1) {
        const difference =
            segmentRank(first.segments[index]) -
            segmentRank(second.segments[index]);
        if (difference !== 0) {
            return difference;
        }
    }
    return first.route.localeCompare(second.route);
};

export const sortedRoutes = (routes: FunctionRoute[]): FunctionRoute[] =>
    [...routes].sort(compareRoutes);

const describeRoute = (route: FunctionRoute): string =>
    route.owner === null
        ? `the site's own functions/${route.path}`
        : `plugin "${route.owner}" (${route.path})`;

export const assertDistinctRoutes = (routes: FunctionRoute[]): void => {
    const claimed = new Map<string, FunctionRoute>();
    for (const route of routes) {
        const key = routeKey(route);
        const earlier = claimed.get(key);
        if (earlier !== undefined) {
            throw new NefantarisError(
                `The function route ${route.route} is provided by both ${describeRoute(earlier)} and ${describeRoute(route)} — Cloudflare Pages can serve only one; remove one of them`
            );
        }
        claimed.set(key, route);
    }
};
