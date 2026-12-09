import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Clock, Link2 } from "lucide-react";
import { pageHref } from "./Markdown";
import type { Publication } from "./types";

export function versionDate(value?: string) {
  const date = new Date((value || "").replace(" ", "T"));
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(
    () => window.matchMedia?.(query).matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

export function trapFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const nodes = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
    ),
  ).filter((node) => node.getClientRects().length && !node.closest("[inert]"));
  const first = nodes[0],
    last = nodes.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

export function PageActions({
  slug,
  publication,
}: {
  slug: string;
  publication: Publication;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const alive = useRef(true);
  const timer = useRef<number | undefined>(undefined);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node))
        menu.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);

  const copy = async (fixed: boolean) => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(
        new URL(
          pageHref(slug, fixed ? publication.id : undefined),
          location.href,
        ).href,
      );
      if (alive.current) {
        setFeedback("Copied");
        timer.current = window.setTimeout(() => {
          if (alive.current) setFeedback("");
        }, 2000);
      }
    } catch {
      if (alive.current)
        setFeedback("Unable to copy link. Copy the address from your browser.");
    }
    if (alive.current && menu.current) {
      menu.current.open = false;
      menu.current.querySelector("summary")?.focus();
    }
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <details
        ref={menu}
        className="copy-links relative"
        onKeyDown={(event) => {
          if (event.key === "Escape" && menu.current) {
            menu.current.open = false;
            menu.current.querySelector("summary")?.focus();
          }
        }}
      >
        <summary className="pc-btn pc-btn--secondary pc-btn--sm list-none select-none">
          {feedback === "Copied" ? (
            <Check size={13} className="text-[var(--pc-accent)]" aria-hidden="true" />
          ) : (
            <Link2 size={13} aria-hidden="true" />
          )}
          <span>Copy link</span>
          <ChevronDown size={13} className="opacity-70" aria-hidden="true" />
        </summary>
        <div className="absolute left-0 top-[calc(100%+6px)] z-30 min-w-[230px] p-1.5 rounded-xl border border-[var(--pc-border-strong)] bg-[var(--pc-surface)] shadow-xl space-y-1">
          <button
            type="button"
            onClick={() => void copy(false)}
            className="w-full text-left px-3 py-2 rounded-lg border-0 bg-transparent hover:bg-[var(--pc-surface-subtle)] cursor-pointer transition-colors"
          >
            <span className="block text-sm font-medium text-[var(--pc-text)]">
              Current page
            </span>
            <small className="block text-xs text-[var(--pc-text-muted)]">
              Follows future updates
            </small>
          </button>
          <button
            type="button"
            onClick={() => void copy(true)}
            className="w-full text-left px-3 py-2 rounded-lg border-0 bg-transparent hover:bg-[var(--pc-surface-subtle)] cursor-pointer transition-colors"
          >
            <span className="block text-sm font-medium text-[var(--pc-text)]">
              This version
            </span>
            <small className="block text-xs text-[var(--pc-text-muted)]">
              Fixed at {versionDate(publication.created)}
            </small>
          </button>
        </div>
      </details>

      <details className="relative">
        <summary className="pc-btn pc-btn--ghost pc-btn--sm list-none select-none">
          <Clock size={13} aria-hidden="true" />
          <span>Version details</span>
        </summary>
        <p className="absolute left-0 top-[calc(100%+6px)] z-30 min-w-[220px] m-0 px-3 py-2 rounded-xl border border-[var(--pc-border-strong)] bg-[var(--pc-surface)] shadow-xl text-xs text-[var(--pc-text-muted)]">
          Publication {publication.sequence} ·{" "}
          {versionDate(publication.created)}
        </p>
      </details>

      {/* Fixed-height status slot prevents layout shift on copy feedback */}
      <span
        className="text-xs font-medium text-[var(--pc-accent)] min-h-[1.25rem] inline-flex items-center"
        role="status"
      >
        {feedback}
      </span>
    </div>
  );
}
