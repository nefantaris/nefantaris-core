export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;

export const isStringRecord = (
    value: unknown
): value is Record<string, string> =>
    isRecord(value) &&
    Object.values(value).every((entry) => typeof entry === "string");
