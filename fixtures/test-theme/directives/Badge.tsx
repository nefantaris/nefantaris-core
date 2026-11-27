import type { DirectiveProps } from "nefantaris";

const Badge = ({ attributes, children }: DirectiveProps) => (
    <p
        data-directive="badge"
        data-highlighted={attributes.highlighted}
        className="flex items-center gap-2"
    >
        {attributes.icon !== undefined && (
            <img src={attributes.icon} alt="" className="size-4" />
        )}
        {attributes.href === undefined ? (
            <span>{children}</span>
        ) : (
            <a href={attributes.href} className="text-link underline">
                {children}
            </a>
        )}
    </p>
);

export default Badge;
