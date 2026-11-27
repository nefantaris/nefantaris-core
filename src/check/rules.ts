export type Severity = "error" | "advice";

export const ruleSeverities = {
    "site/parse": "error",
    "settings/unknown": "advice",
    "settings/invalid-value": "advice",
    "styles/unknown-part": "advice",
    "meta/no-url": "advice",
    "meta/no-og-image": "advice",
    "meta/description-missing": "advice",
    "meta/description-short": "advice",
    "meta/description-long": "advice",
    "links/broken-link": "error",
    "images/missing-file": "error",
    "images/not-webp": "advice",
    "images/large-file": "advice",
    "images/large-dimensions": "advice",
    "images/unreferenced-asset": "advice",
    "directives/missing-attribute": "advice",
    "directives/missing-text": "advice",
    "directives/invalid-attribute": "advice",
    "directives/non-image-body": "advice",
    "a11y/empty-alt": "advice",
    "a11y/heading-skip": "advice",
    "a11y/vague-link-text": "advice",
} as const satisfies Record<string, Severity>;

export type RuleId = keyof typeof ruleSeverities;

export type FindingLocation = {
    file: string;
    key?: string;
    line?: number;
};

export type Finding = {
    severity: Severity;
    rule: RuleId;
    message: string;
    file: string;
    key?: string;
    line?: number;
};

export const finding = (
    rule: RuleId,
    { file, key, line }: FindingLocation,
    message: string
): Finding => {
    const result: Finding = {
        severity: ruleSeverities[rule],
        rule,
        message,
        file,
    };
    if (key !== undefined) result.key = key;
    if (line !== undefined) result.line = line;
    return result;
};
