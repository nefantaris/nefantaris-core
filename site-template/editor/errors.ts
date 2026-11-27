import { siteFiles } from "./files.ts";
import { isRecord, isStringRecord } from "./narrow.ts";

type PreviewError = {
    kind: "build" | "runtime";
    message: string;
    file: string | null;
    line: number | null;
    column: number | null;
};

type SourcePosition = {
    line: number;
    column: number;
};

type StackLocation = SourcePosition & { url: string };

type BuildError = {
    message: string;
    id?: string;
    loc?: { file?: string; line: number; column: number };
};

type Post = (type: string, payload: Record<string, unknown>) => void;

const rememberedErrorKey = "nefantaris-editor-error";
const rootElementId = "root";
const stackLocationPattern = /(https?:\/\/[^\s()]+):(\d+):(\d+)/g;
const diagnosticLocationPattern = /╭─\[\s*[^\s\]]+:(\d+):(\d+)\s*\]/;
const inlineSourceMapPattern =
    /\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/;
const base64Digits =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const vlqDigitBits = 5;
const vlqContinuation = 2 ** vlqDigitBits;

let files: Record<string, string> = siteFiles;
let post: Post | null = null;
let isErrorShown = false;
let hasErrorSinceUpdate = false;
let isUpdatedSinceError = false;
let isAwaitingRender = false;
let failedModuleUrl: string | null = null;
let errorCount = 0;

const sessionStore = (): Storage | null => {
    try {
        return globalThis.sessionStorage;
    } catch {
        return null;
    }
};

const isErrorRemembered = (): boolean =>
    sessionStore()?.getItem(rememberedErrorKey) === "true";

const rememberError = (isShown: boolean): void => {
    if (isShown) {
        sessionStore()?.setItem(rememberedErrorKey, "true");
    } else {
        sessionStore()?.removeItem(rememberedErrorKey);
    }
};

const siteFileOf = (path: string | undefined): string | null => {
    const [file = ""] = (path ?? "").split("?");
    const projectFile = Object.keys(files).find(
        (candidate) =>
            file === `/${candidate}` || file.endsWith(`/${candidate}`)
    );
    return projectFile === undefined ? null : (files[projectFile] ?? null);
};

const noteError = (): void => {
    hasErrorSinceUpdate = true;
    isUpdatedSinceError = false;
    isAwaitingRender = false;
    errorCount += 1;
};

const showError = (error: PreviewError, moduleUrl: string | null): void => {
    isErrorShown = true;
    failedModuleUrl = moduleUrl;
    rememberError(true);
    post?.("error", error);
};

const clearError = (): void => {
    isAwaitingRender = false;
    if (!isErrorShown) {
        return;
    }
    isErrorShown = false;
    failedModuleUrl = null;
    rememberError(false);
    post?.("error-cleared", {});
};

const buildErrorPosition = ({
    loc,
    message,
}: BuildError): SourcePosition | null => {
    if (loc !== undefined) {
        return { line: loc.line, column: loc.column + 1 };
    }
    const label = diagnosticLocationPattern.exec(message);
    return label === null
        ? null
        : { line: Number(label[1]), column: Number(label[2]) };
};

const moduleUrlOf = (id: string | undefined): string | null => {
    const [path = ""] = (id ?? "").split("?");
    return path === ""
        ? null
        : `/@fs${path.startsWith("/") ? "" : "/"}${path}`;
};

const onBuildError = (error: BuildError): void => {
    noteError();
    const position = buildErrorPosition(error);
    showError(
        {
            kind: "build",
            message: error.message,
            file: siteFileOf(error.loc?.file ?? error.id),
            line: position?.line ?? null,
            column: position?.column ?? null,
        },
        moduleUrlOf(error.id ?? error.loc?.file)
    );
};

const vlqValues = (segment: string): number[] => {
    const values: number[] = [];
    let value = 0;
    let shift = 0;
    for (const character of segment) {
        const digit = base64Digits.indexOf(character);
        value += (digit % vlqContinuation) * 2 ** shift;
        if (digit < vlqContinuation) {
            values.push(value % 2 === 0 ? value / 2 : (1 - value) / 2);
            value = 0;
            shift = 0;
        } else {
            shift += vlqDigitBits;
        }
    }
    return values;
};

const mappedPosition = (
    mappings: string,
    { line, column }: SourcePosition
): SourcePosition | null => {
    let sourceLine = 0;
    let sourceColumn = 0;
    let position: SourcePosition | null = null;
    const lines = mappings.split(";").slice(0, line);
    for (const [index, lineMappings] of lines.entries()) {
        let generatedColumn = 0;
        for (const segment of lineMappings.split(",")) {
            const [columnDelta = 0, , lineDelta, columnOffset] =
                vlqValues(segment);
            generatedColumn += columnDelta;
            if (lineDelta !== undefined && columnOffset !== undefined) {
                sourceLine += lineDelta;
                sourceColumn += columnOffset;
                if (index === line - 1 && generatedColumn < column) {
                    position = {
                        line: sourceLine + 1,
                        column: sourceColumn + 1,
                    };
                }
            }
        }
    }
    return position;
};

const decodedBase64 = (text: string): string =>
    new TextDecoder().decode(
        Uint8Array.from(
            atob(text),
            (character) => character.codePointAt(0) ?? 0
        )
    );

const sourcePosition = async (
    location: StackLocation
): Promise<SourcePosition | null> => {
    try {
        const response = await fetch(location.url);
        const encoded = inlineSourceMapPattern.exec(await response.text())?.[1];
        const map: unknown =
            encoded === undefined ? null : JSON.parse(decodedBase64(encoded));
        return isRecord(map) && typeof map.mappings === "string"
            ? mappedPosition(map.mappings, location)
            : null;
    } catch {
        return null;
    }
};

const stackLocations = (error: unknown): StackLocation[] =>
    error instanceof Error && error.stack !== undefined
        ? [...error.stack.matchAll(stackLocationPattern)].map(
              ([, url = "", line, column]) => ({
                  url,
                  line: Number(line),
                  column: Number(column),
              })
          )
        : [];

const siteFileAt = (location: StackLocation): string | null =>
    siteFileOf(URL.parse(location.url)?.pathname);

const errorMessage = (error: unknown, fallback: string): string =>
    error instanceof Error ? `${error.name}: ${error.message}` : fallback;

const onRuntimeError = async (
    error: unknown,
    fallback: string,
    thrownAt: StackLocation[]
): Promise<void> => {
    noteError();
    const location = [...stackLocations(error), ...thrownAt].find(
        (candidate) => siteFileAt(candidate) !== null
    );
    const position =
        location === undefined ? null : await sourcePosition(location);
    showError(
        {
            kind: "runtime",
            message: errorMessage(error, fallback),
            file: location === undefined ? null : siteFileAt(location),
            line: position?.line ?? null,
            column: position?.column ?? null,
        },
        null
    );
};

const onErrorEvent = (event: ErrorEvent): void => {
    const thrown: unknown = event.error;
    if (thrown === null || thrown === undefined) {
        return;
    }
    onRuntimeError(thrown, event.message, [
        { url: event.filename, line: event.lineno, column: event.colno },
    ]);
};

const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    onRuntimeError(event.reason, String(event.reason), []);
};

const isAppRendered = (): boolean =>
    (document.getElementById(rootElementId)?.firstElementChild ?? null) !==
    null;

const isModuleFailing = async (url: string): Promise<boolean> => {
    try {
        const response = await fetch(url, { cache: "no-store" });
        return response.status >= 500;
    } catch {
        return true;
    }
};

const clearIfResolved = async (): Promise<void> => {
    if (!isErrorShown || !isUpdatedSinceError || !isAppRendered()) {
        return;
    }
    const countBeforeCheck = errorCount;
    if (failedModuleUrl !== null && (await isModuleFailing(failedModuleUrl))) {
        return;
    }
    if (errorCount === countBeforeCheck) {
        clearError();
    }
};

const onUpdateApplied = (): void => {
    if (hasErrorSinceUpdate) {
        return;
    }
    isUpdatedSinceError = true;
    clearIfResolved();
};

const onPageChanged = (): void => {
    if (isAwaitingRender && isAppRendered()) {
        clearError();
    } else if (failedModuleUrl === null) {
        clearIfResolved();
    }
};

export const startErrorReporting = (postMessage: Post): void => {
    post = postMessage;
    isErrorShown = isErrorRemembered();
    isAwaitingRender = isErrorShown;
    globalThis.addEventListener("error", onErrorEvent);
    globalThis.addEventListener("unhandledrejection", onUnhandledRejection);
    new MutationObserver(onPageChanged).observe(document.body, {
        subtree: true,
        childList: true,
    });
    import.meta.hot?.on("vite:error", (payload) => onBuildError(payload.err));
    import.meta.hot?.on("vite:beforeUpdate", () => {
        hasErrorSinceUpdate = false;
    });
    import.meta.hot?.on("vite:afterUpdate", onUpdateApplied);
    onPageChanged();
};

if (import.meta.hot) {
    import.meta.hot.accept("./files.ts", (module) => {
        const next: unknown = module?.siteFiles;
        if (isStringRecord(next)) {
            files = next;
        }
    });
}
