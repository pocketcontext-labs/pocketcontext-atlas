/**
 * PocketContext Atlas brand lockup matching PocketContext Crew, Forms and Links.
 */
export default function Brand({
  compact = false,
  href,
}: {
  compact?: boolean;
  href?: string;
}) {
  const content = (
    <div className="product-brand inline-flex items-center gap-2.5 select-none">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 32 32"
        width="28"
        height="28"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="8"
          fill="var(--pc-accent)"
        />
        <rect
          x="7"
          y="8"
          width="8"
          height="16"
          rx="2.2"
          fill="var(--pc-accent-text)"
        />
        <rect
          x="17"
          y="8"
          width="8"
          height="10"
          rx="2.2"
          fill="var(--pc-accent-text)"
          opacity="0.86"
        />
        <rect
          x="17"
          y="20"
          width="3.5"
          height="4"
          rx="1.4"
          fill="var(--pc-accent-text)"
          opacity="0.72"
        />
        <circle cx="23" cy="22" r="2.2" fill="var(--pc-accent-text)" />
      </svg>
      {!compact && (
        <div className="leading-tight text-left">
          <div className="text-sm font-semibold tracking-tight text-[var(--pc-text)]">
            PocketContext
          </div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--pc-accent)]">
            Atlas
          </div>
        </div>
      )}
    </div>
  );

  if (href) {
    return (
      <a
        href={href}
        className="inline-flex items-center rounded-lg hover:opacity-85 transition-opacity no-underline focus-visible:outline-2 focus-visible:outline-[var(--pc-accent)] focus-visible:outline-offset-2"
      >
        {content}
      </a>
    );
  }
  return content;
}
