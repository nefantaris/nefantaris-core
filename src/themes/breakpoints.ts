import { customPropertyDeclarations, isInTheme } from "../cssDeclarations.js";

export type Breakpoint = {
    name: string;
    minWidth: number;
};

const breakpointPrefix = "--breakpoint-";
const breakpointReset = `${breakpointPrefix}*`;
const themeReset = "--*";
const resetValue = "initial";
const rootFontSize = 16;
const lengthPattern = /^(\d+(?:\.\d+)?|\.\d+)(px|rem|em)$/i;

export const templateBreakpoints: Record<string, string> = {
    sm: "40rem",
    md: "48rem",
    lg: "64rem",
    xl: "80rem",
    "2xl": "96rem",
};

const pixelWidth = (value: string): number | undefined => {
    const match = lengthPattern.exec(value);
    if (match?.[1] === undefined || match[2] === undefined) {
        return undefined;
    }
    const amount = Number(match[1]);
    return match[2].toLowerCase() === "px" ? amount : amount * rootFontSize;
};

const declaredBreakpoints = (css: string): Map<string, string> => {
    const breakpoints = new Map(Object.entries(templateBreakpoints));
    const declarations = customPropertyDeclarations(css).filter(
        ({ enclosing }) => isInTheme(enclosing)
    );
    for (const { property, value } of declarations) {
        const isReset = value === resetValue;
        if (
            isReset &&
            (property === breakpointReset || property === themeReset)
        ) {
            breakpoints.clear();
        } else if (
            property.startsWith(breakpointPrefix) &&
            property !== breakpointReset
        ) {
            const name = property.slice(breakpointPrefix.length);
            if (isReset) {
                breakpoints.delete(name);
            } else {
                breakpoints.set(name, value);
            }
        }
    }
    return breakpoints;
};

export const themeBreakpoints = (css: string): Breakpoint[] =>
    [...declaredBreakpoints(css)]
        .flatMap(([name, value]) => {
            const minWidth = pixelWidth(value);
            return minWidth === undefined ? [] : [{ name, minWidth }];
        })
        .sort(
            (left, right) =>
                left.minWidth - right.minWidth ||
                left.name.localeCompare(right.name)
        );
