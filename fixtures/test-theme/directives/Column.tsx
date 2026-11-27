import type { DirectiveProps } from "nefantaris";

const Column = ({ attributes, children }: DirectiveProps) => (
    <section data-directive="column">
        <h2>{attributes.heading}</h2>
        {children}
    </section>
);

export default Column;
