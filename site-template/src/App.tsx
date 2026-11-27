import { useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import {
    modeSettings,
    nav,
    pluginSettingsByBlock,
    posts,
    routes,
    settings,
    site,
} from "./generated/content";
import { applyHead, normalizePath, routeForPath } from "./nefantaris/head";
import { useModeState } from "./nefantaris/modes";
import { renderContent } from "./nefantaris/renderContent";
import {
    resolvedTemplateName,
    routeSummaries,
} from "./nefantaris/routeSummaries";
import type { RouteEntry } from "./nefantaris/types";
import { theme } from "./theme";

type RoutedTemplateProps = {
    entry: RouteEntry;
};

const RoutedTemplate = ({ entry }: RoutedTemplateProps) => {
    const Template = theme.templates[resolvedTemplateName(entry.template)];

    return (
        <Template
            site={site}
            meta={entry.meta}
            posts={posts}
            routes={routeSummaries}
            settings={settings}
        >
            {renderContent(
                entry.body,
                theme.directives,
                settings,
                pluginSettingsByBlock
            )}
        </Template>
    );
};

const App = () => {
    const [location] = useLocation();
    const modes = useModeState(modeSettings);
    const currentPath = normalizePath(location);
    const currentEntry = routeForPath(currentPath);
    const currentTemplate =
        currentEntry === undefined
            ? undefined
            : resolvedTemplateName(currentEntry.template);

    useEffect(() => {
        applyHead(currentPath);
    }, [currentPath]);

    return (
        <theme.Layout
            site={site}
            nav={nav}
            routes={routeSummaries}
            currentPath={currentPath}
            template={currentTemplate}
            modes={modes}
            settings={settings}
        >
            <Switch location={currentPath}>
                {routes.map((entry) => (
                    <Route key={entry.path} path={entry.path}>
                        <RoutedTemplate entry={entry} />
                    </Route>
                ))}
                <Route>
                    <theme.notFound site={site} settings={settings} />
                </Route>
            </Switch>
        </theme.Layout>
    );
};

export default App;
