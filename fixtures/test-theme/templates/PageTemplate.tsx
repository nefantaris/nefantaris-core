import type { TemplateProps } from "nefantaris";

const PageTemplate = ({ meta, children }: TemplateProps) => (
    <article>
        <h1>{meta.title}</h1>
        <div data-part="content">{children}</div>
    </article>
);

export default PageTemplate;
