import { useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  Clock,
  Compass,
  FileText,
  FolderOpen,
  Layers,
  Search,
  Sparkles,
  Tag,
} from "lucide-react";
import { pageHref } from "./Markdown";
import type { PageSummary, Publication } from "./types";
import { groupWelcomePages, onboardingPages } from "./welcome";
import { Button } from "./components/ui/primitives";

const topicIcons = [
  Compass,
  Layers,
  BookOpen,
  FolderOpen,
  Tag,
  Sparkles,
  FileText,
  Clock,
];

export default function WelcomePage({
  pages,
  publication,
  recentPages,
  pinned,
  onSearch,
  onTopicChange,
  onBrowsePages,
}: {
  pages: PageSummary[];
  publication: Publication | null;
  recentPages?: Array<PageSummary & { publishedAt: string }>;
  pinned?: string;
  onSearch: (query: string) => void;
  onTopicChange: (topic: string) => void;
  onBrowsePages: () => void;
}) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupWelcomePages(pages), [pages]);
  const guides = useMemo(() => onboardingPages(pages), [pages]);
  const recent = useMemo(() => {
    const selectedPages = new Map(pages.map((page) => [page.page, page]));
    const seen = new Set<string>();
    const result: Array<PageSummary & { date: Date }> = [];
    for (const item of recentPages ?? []) {
      const selected = selectedPages.get(item.page);
      if (!selected || selected.id !== item.id || seen.has(item.page)) continue;
      const date = new Date(item.publishedAt.replace(" ", "T"));
      if (!Number.isFinite(date.getTime())) continue;
      seen.add(item.page);
      result.push({ ...selected, date });
      if (result.length === 6) break;
    }
    return result;
  }, [pages, recentPages]);
  const href = (page: PageSummary) => pageHref(page.slug, pinned);

  return (
    <div className="welcome-page space-y-8">
      {/* Page header */}
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight m-0">
            Overview
          </h1>
          <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
            Find an answer or explore the knowledge in this space.
          </p>
        </div>
        <span className="pc-chip pc-chip--neutral text-xs tabular-nums">
          {pages.length} {pages.length === 1 ? "page" : "pages"}
        </span>
      </header>

      {/* Search card */}
      <div className="space-y-2">
        <form
          role="search"
          aria-label="Published pages"
          className="pc-card p-1.5 flex items-center gap-2 focus-within:border-[var(--pc-accent)] transition-colors"
          onSubmit={(event) => {
            event.preventDefault();
            if (query.trim()) onSearch(query.trim());
          }}
        >
          <Search
            size={16}
            className="ml-2.5 shrink-0 text-[var(--pc-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            maxLength={500}
            aria-label="Search published pages"
            aria-describedby="welcome-search-note"
            placeholder="Find an answer, topic or guide…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setQuery("");
              }
            }}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-sm text-[var(--pc-text)] py-2 px-1"
          />
          <Button variant="primary" size="sm" type="submit" disabled={!query.trim()}>
            Search
          </Button>
        </form>
        <p
          className="text-xs text-[var(--pc-text-muted)] m-0 px-1"
          id="welcome-search-note"
        >
          Search page titles, summaries and contents in this publication.
        </p>
      </div>

      {/* Recently published */}
      {recent.length > 0 && (
        <section className="space-y-3" aria-labelledby="welcome-recent-heading">
          <div>
            <h2
              id="welcome-recent-heading"
              className="text-base font-semibold tracking-tight m-0"
            >
              Recently published
            </h2>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
              {pinned
                ? "New and updated pages in this historical view."
                : "New and updated pages in this space."}
            </p>
          </div>
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 list-none p-0 m-0">
            {recent.map((page) => (
              <li key={page.page} className="min-w-0">
                <a
                  href={href(page)}
                  className="pc-card h-full p-4 flex flex-col justify-between gap-2.5 no-underline hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <span className="block text-sm font-semibold text-[var(--pc-text)] leading-snug">
                      {page.title}
                    </span>
                    {page.summary && (
                      <span className="block text-xs text-[var(--pc-text-muted)] line-clamp-2 leading-relaxed">
                        {page.summary}
                      </span>
                    )}
                  </div>
                  <time
                    dateTime={page.date.toISOString()}
                    className="text-[11px] font-medium text-[var(--pc-text-muted)] tabular-nums"
                  >
                    {page.date.toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </time>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Getting started guides */}
      {guides.length > 0 && (
        <details className="pc-card group overflow-hidden">
          <summary className="flex items-center justify-between gap-3 px-4 py-3.5 cursor-pointer select-none list-none hover:bg-[var(--pc-surface-subtle)]/60 transition-colors">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--pc-text)]">
              <ChevronRight
                size={15}
                className="text-[var(--pc-text-muted)] transition-transform group-open:rotate-90"
                aria-hidden="true"
              />
              <span>Getting started</span>
            </span>
            <small className="pc-chip pc-chip--neutral">
              {guides.length} {guides.length === 1 ? "guide" : "guides"}
            </small>
          </summary>
          <ol className="divide-y divide-[var(--pc-border)] border-t border-[var(--pc-border)] list-none p-0 m-0">
            {guides.map((page) => (
              <li key={page.page}>
                <a
                  href={href(page)}
                  className="flex flex-col gap-0.5 px-4 py-3 no-underline hover:bg-[var(--pc-surface-subtle)]/50 transition-colors"
                >
                  <strong className="text-sm font-medium text-[var(--pc-text)]">
                    {page.title}
                  </strong>
                  {page.summary && (
                    <span className="text-xs text-[var(--pc-text-muted)]">
                      {page.summary}
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ol>
        </details>
      )}

      {/* Explore by topic */}
      {groups.length > 0 && (
        <section className="space-y-3" aria-labelledby="welcome-topics-heading">
          <div className="flex items-end justify-between gap-3 flex-wrap">
            <div>
              <h2
                id="welcome-topics-heading"
                className="text-base font-semibold tracking-tight m-0"
              >
                Explore by topic
              </h2>
              <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
                Find a starting point, then follow the connections.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => onBrowsePages()}>
              Browse all pages
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {groups
              .filter(
                (group) =>
                  group.pages.length > 0 ||
                  Boolean("definition" in group && group.definition),
              )
              .map((group, index) => {
                const Icon = topicIcons[index % topicIcons.length];
                return (
                  <button
                    type="button"
                    key={group.id}
                    onClick={() => {
                      onTopicChange(group.id);
                      setQuery("");
                    }}
                    className="pc-card p-4 text-left flex flex-col justify-between gap-3 cursor-pointer hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 transition-colors"
                  >
                    <div className="space-y-2 w-full">
                      <div className="flex items-center justify-between gap-2">
                        <span className="w-8 h-8 rounded-lg bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center shrink-0">
                          <Icon size={15} aria-hidden="true" />
                        </span>
                        <small className="text-xs font-medium text-[var(--pc-text-muted)] tabular-nums">
                          {group.pages.length}{" "}
                          {group.pages.length === 1 ? "page" : "pages"}
                        </small>
                      </div>
                      <strong className="block text-sm font-semibold text-[var(--pc-text)]">
                        {group.title}
                      </strong>
                      {group.description && (
                        <span className="block text-xs text-[var(--pc-text-muted)] line-clamp-2 leading-relaxed">
                          {group.description}
                        </span>
                      )}
                    </div>
                    <span
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--pc-accent)]"
                      aria-hidden="true"
                    >
                      Explore <ArrowRight size={12} />
                    </span>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {/* Footer */}
      <footer className="pt-4 border-t border-[var(--pc-border)] flex items-center justify-between gap-3 flex-wrap text-xs text-[var(--pc-text-muted)]">
        <span>Published knowledge in this space.</span>
        <span className="tabular-nums">
          {publication
            ? `${pinned ? "Historical" : "Live"} publication ${publication.sequence}`
            : "No publication yet"}
        </span>
      </footer>
    </div>
  );
}
