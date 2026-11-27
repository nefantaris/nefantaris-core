import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

const bodylessMethods = new Set(["GET", "HEAD"]);

const handlerNameFor = (method) =>
    `onRequest${method.charAt(0)}${method.slice(1).toLowerCase()}`;

const decodedSegments = (pathname) => {
    try {
        return pathname
            .split("/")
            .filter((segment) => segment !== "")
            .map((segment) => decodeURIComponent(segment));
    } catch {
        return undefined;
    }
};

const paramsFor = (routeSegments, pathSegments) => {
    const params = {};
    for (const [index, segment] of routeSegments.entries()) {
        if (segment.kind === "rest") {
            params[segment.name] = pathSegments.slice(index);
            return params;
        }
        const pathSegment = pathSegments[index];
        if (pathSegment === undefined) {
            return undefined;
        }
        if (segment.kind === "param") {
            params[segment.name] = pathSegment;
        } else if (segment.value !== pathSegment) {
            return undefined;
        }
    }
    return routeSegments.length === pathSegments.length ? params : undefined;
};

const readDevVars = async (file) => {
    try {
        return parseEnv(await readFile(file, "utf8"));
    } catch (error) {
        if (error?.code === "ENOENT") {
            return {};
        }
        throw error;
    }
};

const bodyOf = async (req) => {
    const chunks = [];
    for await (const chunk of req) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
};

const headersOf = (req) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) {
            if (item !== undefined) {
                headers.append(name, item);
            }
        }
    }
    return headers;
};

const requestFrom = async (req, url) =>
    new Request(url, {
        method: req.method,
        headers: headersOf(req),
        body: bodylessMethods.has(req.method) ? undefined : await bodyOf(req),
    });

const sendResponse = async (res, response) => {
    res.statusCode = response.status;
    response.headers.forEach((value, name) => {
        if (name !== "set-cookie") {
            res.setHeader(name, value);
        }
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) {
        res.setHeader("set-cookie", cookies);
    }
    res.end(Buffer.from(await response.arrayBuffer()));
};

const requestUrl = (req) => {
    const protocol = req.socket.encrypted ? "https" : "http";
    return new URL(
        req.originalUrl ?? req.url,
        `${protocol}://${req.headers.host}`
    );
};

const findHandler = async (server, functions, req, pathSegments) => {
    for (const route of functions) {
        const params = paramsFor(route.segments, pathSegments);
        if (params === undefined) {
            continue;
        }
        const module = await server.environments.ssr.runner.import(route.file);
        const handler = module[handlerNameFor(req.method)] ?? module.onRequest;
        if (typeof handler === "function") {
            return { handler, params };
        }
    }
    return undefined;
};

const contextFor = (server, request, url, params, env) => ({
    request,
    env,
    params,
    data: {},
    functionPath: url.pathname,
    waitUntil: (promise) => {
        Promise.resolve(promise).catch((error) => {
            server.config.logger.error(
                `A plugin function's waitUntil promise failed: ${error instanceof Error ? error.message : String(error)}`
            );
        });
    },
});

export const pluginFunctions = (server, readLive) => async (req, res, next) => {
    const { functions, devVars } = readLive();
    const url = requestUrl(req);
    const pathSegments = decodedSegments(url.pathname);
    if (functions.length === 0 || pathSegments === undefined) {
        next();
        return;
    }
    try {
        const found = await findHandler(server, functions, req, pathSegments);
        if (found === undefined) {
            next();
            return;
        }
        const request = await requestFrom(req, url);
        const env = await readDevVars(devVars);
        const response = await found.handler(
            contextFor(server, request, url, found.params, env)
        );
        await sendResponse(res, response);
    } catch (error) {
        next(error);
    }
};
