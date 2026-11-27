import type { DirectiveProps } from "nefantaris";

const Columns = ({ attributes, children }: DirectiveProps) => (
    <div
        data-directive="columns"
        data-gap={attributes.gap}
        className={
            attributes.gap === "wide"
                ? "grid grid-cols-2 gap-8"
                : "grid grid-cols-2 gap-3"
        }
    >
        {children}
    </div>
);

export default Columns;
