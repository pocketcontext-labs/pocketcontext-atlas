import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { pageHref } from "./Markdown";
import { spaceLink } from "./spaceLinks";
import {
  filterWelcomePages,
  groupWelcomePages,
  groupWelcomePagesByType,
  isWelcomeView,
  WELCOME_VIEWS,
} from "./welcome";
import { isNavigationDefinition } from "./navigation";
import type { PageSummary } from "./types";
import { Button } from "./components/ui/primitives";

export interface DirectoryState {
  topic?: string;
  view?: string;
  filter?: string;
  sort?: string;
}

export function pagesHref(
  state: DirectoryState = {},
  publication?: string,
): string {
  const params = new URLSearchParams();
  if (publication) params.set("publication", publication);
  for (const key of ["topic", "view", "filter", "sort"] as const)
    if (state[key]) params.set(key, state[key]!);
  return spaceLink(`#/pages${params.size ? `?${params}` : ""}`);
}

export default function PagesDirectory({
  pages,
  publication,
  state,
  onNavigate,
}: {
  pages: PageSummary[];
  publication?: string;
  state: DirectoryState;
  onNavigate: (href: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  const groups = groupWelcomePages(pages);
  const selected = groups.find((group) => group.id === state.topic);
  const mode = isWelcomeView(state.view) ? state.view : "alphabetical";
  const filtered = filterWelcomePages(
    state.topic ? selected?.pages || [] : pages,
    state.filter || "",
  );
  const sort = state.sort === "-title" ? "-title" : "title";
  const ordered = sort === "-title" ? [...filtered].reverse() : filtered;
  const results =
    mode === "topics"
      ? groups
          .filter((group) => !state.topic || group.id === state.topic)
          .map((group) => ({
            ...group,
            pages: ordered.filter((page) =>
              group.pages.some((member) => member.page === page.page),
            ),
          }))
      : mode === "types"
        ? groupWelcomePagesByType(ordered).map((group) => ({
            ...group,
            pages: sort === "-title" ? [...group.pages].reverse() : group.pages,
          }))
        : [{ id: "all", title: "Published pages", pages: ordered }];

  const navigate = (patch: DirectoryState) =>
    onNavigate(pagesHref({ ...state, ...patch }, publication));

  const renderPages = (items: PageSummary[]) => (
    <ul className="pc-card divide-y divide-[var(--pc-border)] list-none p-0 m-0 overflow-hidden">
      {items.map((page) => (
        <li key={page.page}>
          <a
            href={pageHref(page.slug, publication)}
            className="flex items-start justify-between gap-3 px-4 py-3 no-underline hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <strong className="block text-sm font-medium text-[var(--pc-text)]">
                {page.title}
              </strong>
              {page.summary && (
                <span className="block text-xs text-[var(--pc-text-muted)] line-clamp-2">
                  {page.summary}
                </span>
              )}
            </div>
            <small className="pc-chip pc-chip--neutral shrink-0 mt-0.5">
              {page.kind}
            </small>
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <section
      className="welcome-page pages-directory space-y-6"
      aria-labelledby="pages-directory-title"
    >
      <header className="space-y-1">
        <h1
          id="pages-directory-title"
          ref={heading}
          tabIndex={-1}
          className="text-2xl sm:text-3xl font-semibold tracking-tight m-0 outline-none"
        >
          All pages
        </h1>
        <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
          Browse the published knowledge in this space.
        </p>
      </header>

      {/* Filter toolbar */}
      <div className="pc-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Filter pages</span>
          <input
            type="search"
            maxLength={500}
            className="pc-input"
            value={state.filter || ""}
            placeholder="Title, summary or page type…"
            onChange={(event) => navigate({ filter: event.target.value })}
          />
        </label>
        <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Topic</span>
          <select
            className="pc-select"
            value={state.topic || ""}
            onChange={(event) => navigate({ topic: event.target.value })}
          >
            <option value="">All topics</option>
            {state.topic && !selected && (
              <option value={state.topic}>Topic unavailable</option>
            )}
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.title} ({group.pages.length})
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Group by</span>
          <select
            className="pc-select"
            value={mode}
            onChange={(event) => navigate({ view: event.target.value })}
          >
            {WELCOME_VIEWS.map((view) => (
              <option key={view.id} value={view.id}>
                {view.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Sort</span>
          <select
            className="pc-select"
            value={sort}
            onChange={(event) => navigate({ sort: event.target.value })}
          >
            <option value="title">Name A–Z</option>
            <option value="-title">Name Z–A</option>
          </select>
        </label>
      </div>

      {/* Status + clear */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p role="status" className="text-xs font-medium text-[var(--pc-text-muted)] m-0 tabular-nums">
          {filtered.length} of {pages.length} pages
          {state.topic && selected ? ` · ${selected.title}` : ""}
        </p>
        {Boolean(state.filter || state.topic) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate({ filter: "", topic: "" })}
          >
            <X size={13} aria-hidden="true" />
            Clear filters
          </Button>
        )}
      </div>

      {/* Grouped page lists */}
      <div className="space-y-6">
        {results
          .filter((group) => group.pages.length > 0)
          .map((group) => (
            <section
              className="space-y-2.5"
              key={group.id}
              aria-label={group.title}
            >
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                {group.title}
              </h2>
              {renderPages(group.pages)}
            </section>
          ))}

        {mode === "topics" &&
          !state.topic &&
          filtered.some(isNavigationDefinition) && (
            <section className="space-y-2.5" aria-label="Navigation definitions">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                Navigation definitions
              </h2>
              {renderPages(ordered.filter(isNavigationDefinition))}
            </section>
          )}
      </div>

      {!filtered.length && (
        <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
          {state.topic && !selected
            ? "This topic is unavailable in this publication."
            : pages.length
              ? "No pages match these filters."
              : "No pages have been published in this space yet."}
        </p>
      )}
    </section>
  );
}
