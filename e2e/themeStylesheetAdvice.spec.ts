import { expect, test } from "@playwright/test";
import type { SettingDefinitions } from "../src/settings/definitions.js";
import { settingDefaultDrift } from "../src/settings/drift.js";
import {
    missingSemanticColors,
    semanticColorNames,
} from "../src/themes/semanticColors.js";

const settings: SettingDefinitions = {
    primaryColor: {
        type: "color",
        label: "Primary",
        description: null,
        group: null,
        css: "--brand-primary",
        default: { light: "#0e6b5f", dark: "#e8906f" },
        example: null,
    },
    onPrimary: {
        type: "color",
        label: "On primary",
        description: null,
        group: null,
        css: "--brand-on-primary",
        default: { light: "#ffffff", dark: "#ffffff" },
        example: null,
    },
    mutedColor: {
        type: "color",
        label: "Muted",
        description: null,
        group: null,
        css: "--brand-muted",
        default: { light: "#555555", dark: "#aaaaaa" },
        example: null,
    },
    font: {
        type: "select",
        label: "Font",
        description: null,
        group: null,
        css: "--brand-font",
        options: [
            {
                value: "sans",
                label: "Sans",
                css: '"Open Sans", system-ui, sans-serif',
            },
            { value: "serif", label: "Serif", css: "Georgia, serif" },
        ],
        default: "sans",
        example: null,
    },
    radius: {
        type: "select",
        label: "Corners",
        description: null,
        group: null,
        css: "--radius-md",
        options: [
            { value: "soft", label: "Soft", css: "0.375rem" },
            { value: "square", label: "Square", css: "0" },
        ],
        default: "soft",
        example: null,
    },
};

const stylesheet = `@theme {
    --radius-md: 0.5rem;
}

@theme inline {
    --color-brand-primary: var(--brand-primary);
}

@layer base {
    :root {
        --brand-primary: #0E6B5F;
        --brand-on-primary: #fff;
        --brand-muted: color-mix(in oklab, var(--brand-text) 60%, white);
        --brand-font: 'Open Sans',system-ui,   sans-serif;
    }

    @media screen {
        :root[data-mode="dark"] {
            --brand-primary: #93c5fd;
            --brand-on-primary: #ffffff !important;
        }
    }

    @media print {
        :root {
            --brand-primary: #000000;
        }
    }

    .callout {
        --brand-primary: #123456;
    }
}

:root {
    --brand-on-primary: #000000;
}

@media (min-width: 40rem) {
    @layer base {
        :root {
            --brand-primary: #abcdef;
        }
    }
}
`;

test.describe("theme check stylesheet advice", () => {
    test("reports layered literal values that differ from a setting's default, light and dark", () => {
        expect(
            settingDefaultDrift(stylesheet, settings, ["light", "dark"])
        ).toEqual([
            {
                setting: "primaryColor",
                property: "--brand-primary",
                mode: "dark",
                declared: "#93c5fd",
                expected: "#e8906f",
                line: 19,
            },
            {
                setting: "radius",
                property: "--radius-md",
                mode: "light",
                declared: "0.5rem",
                expected: "0.375rem",
                line: 2,
            },
        ]);
    });

    test("compares dark rules only for a theme that ships the dark mode", () => {
        expect(
            settingDefaultDrift(stylesheet, settings, ["light"]).map(
                ({ setting, mode }) => `${setting} ${mode}`
            )
        ).toEqual(["radius light"]);
    });

    test("skips a stylesheet it cannot read as declarations without failing", () => {
        expect(
            settingDefaultDrift(
                "@layer base { :root { --brand-primary: ",
                settings,
                ["light", "dark"]
            )
        ).toEqual([]);
        expect(
            settingDefaultDrift(
                "}}} :root { --brand-primary: #000 }",
                settings,
                ["light"]
            )
        ).toEqual([]);
    });

    test("lists the semantic colours a theme's @theme blocks do not declare", () => {
        const complete = `@theme inline {\n${semanticColorNames
            .map((name) => `    --color-${name}: var(--${name});`)
            .join("\n")}\n}\n`;
        const partial = `@theme {
    --color-brand-primary: #0e6b5f;
    --color-brand-text: #1c1b19;
}

:root {
    --color-brand-danger: #b91c1c;
}
`;

        expect(missingSemanticColors(complete)).toEqual([]);
        expect(missingSemanticColors(partial)).toEqual([
            "brand-primaryHover",
            "brand-onPrimary",
            "brand-muted",
            "brand-background",
            "brand-surface",
            "brand-border",
            "brand-danger",
            "brand-onDanger",
        ]);
        expect(missingSemanticColors("")).toEqual(semanticColorNames);
    });
});
