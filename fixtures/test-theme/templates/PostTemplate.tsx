import type { TemplateProps } from "nefantaris";

const PostTemplate = ({ meta, children }: TemplateProps) => (
    <article>
        <header data-part="post-header">
            <h1>{meta.title}</h1>
            {meta.date !== undefined && (
                <time dateTime={meta.date}>{meta.date}</time>
            )}
        </header>
        <div data-part="content">{children}</div>
    </article>
);

export default PostTemplate;
