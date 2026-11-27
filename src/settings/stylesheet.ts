import type { Mode } from "../modes.js";
import type {
    SettingDefinitions,
    SettingValue,
    SettingValues,
} from "./definitions.js";

type Declaration = { property: string; value: string };

const darkModeSelector = ':root:where([data-mode="dark"])';
const screenMedia = "@media screen";
const indentUnit = "    ";

export const settingsLayerName = "nefantaris-settings";

const colorOf = (value: SettingValue, mode: Mode): string | undefined =>
    typeof value === "object" && value !== null ? value[mode] : undefined;

const colorDeclarations = (
    definitions: SettingDefinitions,
    values: SettingValues,
    mode: Mode
): Declaration[] =>
    Object.entries(definitions).flatMap(([name, definition]): Declaration[] => {
        const color = colorOf(values[name], mode);
        return definition.type === "color" &&
            definition.css !== null &&
            color !== undefined
            ? [{ property: definition.css, value: color }]
            : [];
    });

const choiceDeclarations = (
    definitions: SettingDefinitions,
    values: SettingValues
): Declaration[] =>
    Object.entries(definitions).flatMap(([name, definition]): Declaration[] => {
        if (definition.type !== "select" || definition.css === null) {
            return [];
        }
        const option = definition.options.find(
            (candidate) => candidate.value === values[name]
        );
        return option === undefined
            ? []
            : [{ property: definition.css, value: option.css ?? option.value }];
    });

const ruleLines = (selector: string, declarations: Declaration[]): string[] => [
    `${selector} {`,
    ...declarations.map(({ property, value }) => `    ${property}: ${value};`),
    "}",
];

const rootRule = (declarations: Declaration[]): string[] =>
    declarations.length === 0
        ? []
        : [ruleLines(":root", declarations).join("\n")];

const indented = (block: string): string =>
    block
        .split("\n")
        .map((line) => (line === "" ? line : `${indentUnit}${line}`))
        .join("\n");

const darkScreenRule = (declarations: Declaration[]): string[] =>
    declarations.length === 0
        ? []
        : [
              [
                  `${screenMedia} {`,
                  indented(
                      ruleLines(darkModeSelector, declarations).join("\n")
                  ),
                  "}",
              ].join("\n"),
          ];

export const settingsStylesheet = (
    definitions: SettingDefinitions,
    values: SettingValues,
    themeModes: Mode[]
): string => {
    const rules = [
        ...rootRule([
            ...colorDeclarations(definitions, values, "light"),
            ...choiceDeclarations(definitions, values),
        ]),
        ...(themeModes.includes("dark")
            ? darkScreenRule(colorDeclarations(definitions, values, "dark"))
            : []),
    ];
    return rules.length === 0
        ? ""
        : `@layer ${settingsLayerName} {\n${indented(rules.join("\n\n"))}\n}\n`;
};
