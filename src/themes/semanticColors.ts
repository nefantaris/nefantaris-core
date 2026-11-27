import { customPropertyDeclarations, isInTheme } from "../cssDeclarations.js";

export const semanticColorNames = [
    "brand-primary",
    "brand-primaryHover",
    "brand-onPrimary",
    "brand-text",
    "brand-muted",
    "brand-background",
    "brand-surface",
    "brand-border",
    "brand-danger",
    "brand-onDanger",
];

const colorTokenPrefix = "--color-";

export const semanticColorToken = (name: string): string =>
    `${colorTokenPrefix}${name}`;

export const missingSemanticColors = (css: string): string[] => {
    const declared = new Set(
        customPropertyDeclarations(css)
            .filter(({ enclosing }) => isInTheme(enclosing))
            .map(({ property }) => property)
    );
    return semanticColorNames.filter(
        (name) => !declared.has(semanticColorToken(name))
    );
};
