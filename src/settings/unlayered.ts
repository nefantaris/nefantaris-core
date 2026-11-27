import {
    customPropertyDeclarations,
    isLayered,
    isPrintOnly,
} from "../cssDeclarations.js";
import { settingCssProperty, type SettingDefinitions } from "./definitions.js";

export type UnlayeredSettingProperty = {
    setting: string;
    property: string;
    line: number;
};

export const settingsByProperty = (
    definitions: SettingDefinitions
): Map<string, string> =>
    new Map(
        Object.entries(definitions).flatMap(([name, definition]) => {
            const property = settingCssProperty(definition);
            return property === null ? [] : [[property, name]];
        })
    );

export const unlayeredSettingProperties = (
    css: string,
    definitions: SettingDefinitions
): UnlayeredSettingProperty[] => {
    const settings = settingsByProperty(definitions);
    return customPropertyDeclarations(css).flatMap(
        ({ property, line, enclosing }) => {
            const setting = settings.get(property);
            return setting === undefined ||
                isLayered(enclosing) ||
                isPrintOnly(enclosing)
                ? []
                : [{ setting, property, line }];
        }
    );
};
