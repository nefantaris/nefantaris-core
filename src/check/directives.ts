import { blockOwner } from "../blocks.js";
import type { DirectiveUse } from "../content/types.js";
import {
    attributeValueRule,
    isValidAttributeValue,
} from "../directives/attributes.js";
import {
    directiveSchemaFor,
    type CheckContext,
    type CheckedPage,
} from "./context.js";
import { finding, type Finding } from "./rules.js";

const providerOf = (context: CheckContext, block: string): string => {
    const plugin = blockOwner(context.blocks, block);
    return plugin === null ? "the theme" : `plugin "${plugin}"`;
};

const useFindings = (
    context: CheckContext,
    page: CheckedPage,
    use: DirectiveUse
): Finding[] => {
    const schema = directiveSchemaFor(context.blocks, use.name);
    if (schema === undefined) {
        return [];
    }
    const location = { file: page.file, line: use.line };
    const bodyFindings =
        use.hasNonImageBody === true
            ? [
                  finding(
                      "directives/non-image-body",
                      location,
                      `The "${use.name}" block takes a list of images, and its body holds something else as well; the theme may show only the images.`
                  ),
              ]
            : [];
    const textFindings =
        schema.text?.required === true && use.hasText !== true
            ? [
                  finding(
                      "directives/missing-text",
                      location,
                      `The "${use.name}" block needs its text (${schema.text.label}), which ${providerOf(context, use.name)} requires; write it in brackets, as in ::${use.name}[…].`
                  ),
              ]
            : [];
    const attributeFindings = Object.entries(schema.attributes).flatMap(
        ([name, attribute]): Finding[] => {
            const value = Object.hasOwn(use.attributes, name)
                ? use.attributes[name]
                : undefined;
            if (value === undefined) {
                return attribute.required
                    ? [
                          finding(
                              "directives/missing-attribute",
                              location,
                              `The "${use.name}" block needs "${name}" (${attribute.label}), which ${providerOf(context, use.name)} requires.`
                          ),
                      ]
                    : [];
            }
            return isValidAttributeValue(attribute, value)
                ? []
                : [
                      finding(
                          "directives/invalid-attribute",
                          location,
                          `The "${use.name}" block's "${name}" is "${value}", which ${attributeValueRule(attribute)}.`
                      ),
                  ];
        }
    );
    return [...bodyFindings, ...textFindings, ...attributeFindings];
};

export const directiveFindings = (context: CheckContext): Finding[] =>
    context.pages.flatMap((page) =>
        page.directiveUses.flatMap((use) => useFindings(context, page, use))
    );
