import { useEffect, useRef, useState } from "react";
import { ArrowUp, Search } from "lucide-react";
import { pb, query } from "./api";
import { evidenceHref } from "./EvidenceBrowser";
import { Button } from "./components/ui/primitives";

export const SOURCE_PAGE_SIZE = 50;
const orders = {
  newest: "created DESC, id DESC",
  oldest: "created ASC, id ASC",
  title: "title COLLATE NOCASE ASC, id ASC",
} as const;
export type SourceOrder = keyof typeof orders;
export function sourceOrder(value: unknown): SourceOrder {
  return typeof value === "string" && Object.hasOwn(orders, value)
    ? (value as SourceOrder)
    : "newest";
}
/** Sources whose original has no rendition of any kind: the agent still has to convert it. */
export type SourceFilter = "" | "pending";
export function sourceFilter(value: unknown): SourceFilter {
  return value === "pending" ? "pending" : "";
}
const pendingCondition =
  "NOT EXISTS (SELECT 1 FROM renditions r WHERE r.source=s.id)";

export function sourceDirectoryHref(
  offset = 0,
  order: SourceOrder = "newest",
  publication = "",
  id = "",
  filter: SourceFilter = "",
) {
  const href = evidenceHref("sources", id, "", publication, offset);
  return `${href}${href.includes("?") ? "&" : "?"}order=${order}${sourceFilter(filter) ? `&filter=${sourceFilter(filter)}` : ""}`;
}

export function SourceSearchForm({
  term = "",
  publication = "",
}: {
  term?: string;
  publication?: string;
}) {
  const [draft, setDraft] = useState(term);
  useEffect(() => setDraft(term), [term]);
  return (
    <form
      className="source-directory-search pc-card p-1.5 flex items-center gap-2 focus-within:border-[var(--pc-accent)] transition-colors"
      role="search"
      aria-label="Search source content"
      onSubmit={(event) => {
        event.preventDefault();
        location.hash = evidenceHref("sources", "", draft.trim(), publication);
      }}
    >
      <Search
        size={16}
        className="ml-2.5 shrink-0 text-[var(--pc-text-muted)]"
        aria-hidden="true"
      />
      <label className="sr-only" htmlFor="source-directory-search">
        Search all sources
      </label>
      <input
        id="source-directory-search"
        type="search"
        maxLength={500}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="Search titles, filenames and source text…"
        className="flex-1 min-w-0 bg-transparent border-0 outline-none text-sm text-[var(--pc-text)] py-2 px-1"
      />
      <Button variant="primary" size="sm" type="submit">
        Search
      </Button>
      {term && (
        <a
          href={sourceDirectoryHref(0, "newest", publication)}
          className="pc-btn pc-btn--ghost pc-btn--sm"
        >
          Clear search
        </a>
      )}
    </form>
  );
}

type SourceRow = {
  id: string;
  title: string;
  original_name: string;
  source_date: string;
  created: string;
  renditions: number;
};

export default function SourceDirectory({
  space,
  count,
  offset,
  order: requestedOrder,
  publication = "",
  filter: requestedFilter = "",
}: {
  space: string;
  count: number | null;
  offset: number;
  order?: SourceOrder;
  publication?: string;
  filter?: SourceFilter;
}) {
  const order = sourceOrder(requestedOrder);
  const filter = sourceFilter(requestedFilter);
  const [authEpoch, setAuthEpoch] = useState(0);
  useEffect(
    () => pb.authStore.onChange(() => setAuthEpoch((value) => value + 1)),
    [],
  );
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    rows: SourceRow[];
    more: boolean;
    pending: number | null;
  } | null>(null);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const safeOffset = Math.min(
    100000,
    Math.max(0, Math.floor(offset / SOURCE_PAGE_SIZE) * SOURCE_PAGE_SIZE),
  );
  const key = `${space}:${safeOffset}:${order}:${filter}:${authEpoch}`;
  const [pending, setPending] = useState(true);

  useEffect(() => {
    let active = true;
    setLoaded(null);
    setError("");
    setPending(true);
    if (!/^[a-z0-9]{15}$/.test(space)) {
      setError("This space is unavailable.");
      setPending(false);
      return;
    }
    const scope = `s.space='${space}'${filter ? ` AND ${pendingCondition}` : ""}`;
    void Promise.all([
      query<SourceRow>(
        `SELECT s.id,s.title,s.original_name,s.source_date,s.created,(SELECT count(*) FROM renditions r WHERE r.source=s.id) AS renditions FROM sources s WHERE ${scope} ORDER BY ${orders[order]} LIMIT ${SOURCE_PAGE_SIZE + 1} OFFSET ${safeOffset}`,
      ),
      filter
        ? query<{ count: number }>(
            `SELECT count(*) AS count FROM sources s WHERE ${scope}`,
          )
        : null,
    ])
      .then(([rows, pendingCount]) => {
        if (active)
          setLoaded({
            key,
            rows: rows.slice(0, SOURCE_PAGE_SIZE),
            more: rows.length > SOURCE_PAGE_SIZE,
            pending:
              pendingCount?.length === 1 &&
              Number.isSafeInteger(pendingCount[0].count) &&
              pendingCount[0].count >= 0
                ? pendingCount[0].count
                : null,
          });
      })
      .catch((reason) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "Sources are unavailable. Please retry.",
          );
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [key, count, retry]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    document.getElementById("reader")?.scrollTo(0, 0);
  }, [safeOffset, order]);

  const rows = loaded?.key === key ? loaded.rows : [];
  const more = loaded?.key === key && loaded.more;
  const total = filter ? (loaded?.key === key ? loaded.pending : null) : count;
  const totalPages =
    total === null ? null : Math.max(1, Math.ceil(total / SOURCE_PAGE_SIZE));
  const page = Math.floor(safeOffset / SOURCE_PAGE_SIZE) + 1;
  const [jump, setJump] = useState(String(page));
  useEffect(() => setJump(String(page)), [page]);

  const pager = (
    <nav
      className="flex items-center justify-between gap-3 flex-wrap text-xs"
      aria-label="Source pages"
    >
      {safeOffset > 0 ? (
        <a
          className="pc-btn pc-btn--secondary pc-btn--sm"
          href={sourceDirectoryHref(
            Math.max(0, safeOffset - SOURCE_PAGE_SIZE),
            order,
            publication,
            "",
            filter,
          )}
        >
          ← Previous
        </a>
      ) : (
        <span
          aria-disabled="true"
          className="pc-btn pc-btn--secondary pc-btn--sm opacity-45 pointer-events-none"
        >
          ← Previous
        </span>
      )}

      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = Number(jump);
          if (
            Number.isSafeInteger(next) &&
            next >= 1 &&
            next <= (totalPages || 2001)
          )
            location.hash = sourceDirectoryHref(
              (next - 1) * SOURCE_PAGE_SIZE,
              order,
              publication,
              "",
              filter,
            );
        }}
      >
        <label className="inline-flex items-center gap-1.5 text-[var(--pc-text-muted)]">
          <span>Page</span>
          <input
            aria-label="Source page number"
            type="number"
            min="1"
            max={totalPages || 2001}
            value={jump}
            onChange={(event) => setJump(event.target.value)}
            required
            className="pc-input w-16! min-h-[30px]! py-1! px-2! text-center tabular-nums"
          />
        </label>
        {totalPages !== null && (
          <span className="text-[var(--pc-text-muted)] tabular-nums">
            of {totalPages.toLocaleString()}
          </span>
        )}
        <Button variant="secondary" size="sm" type="submit">
          Go
        </Button>
      </form>

      {more ? (
        <a
          className="pc-btn pc-btn--secondary pc-btn--sm"
          href={sourceDirectoryHref(
            safeOffset + SOURCE_PAGE_SIZE,
            order,
            publication,
            "",
            filter,
          )}
        >
          Next →
        </a>
      ) : (
        <span
          aria-disabled="true"
          className="pc-btn pc-btn--secondary pc-btn--sm opacity-45 pointer-events-none"
        >
          Next →
        </span>
      )}
    </nav>
  );

  return (
    <section className="space-y-5" aria-busy={pending}>
      <header className="space-y-1">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl sm:text-3xl font-semibold tracking-tight m-0 outline-none"
        >
          Sources
        </h1>
        <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
          Original evidence in this space, including sources not yet cited in a
          page.
        </p>
      </header>

      <SourceSearchForm publication={publication} />

      <div className="flex items-end justify-between gap-3 flex-wrap">
        <p
          role="status"
          className="text-xs font-medium text-[var(--pc-text-muted)] m-0 tabular-nums"
        >
          {pending
            ? "Loading sources…"
            : rows.length
              ? `${(safeOffset + 1).toLocaleString()}–${(safeOffset + rows.length).toLocaleString()}${total === null ? "" : ` of ${total.toLocaleString()}`} ${filter ? "sources needing extraction" : "sources"}`
              : total === 0
                ? filter
                  ? "0 sources needing extraction"
                  : "0 sources"
                : "No sources on this page"}
        </p>

        <div className="flex items-center gap-3 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
            <span>Show</span>
            <select
              aria-label="Filter sources"
              className="pc-select w-auto! min-h-[32px]! py-1! text-xs!"
              value={filter}
              onChange={(event) => {
                location.hash = sourceDirectoryHref(
                  0,
                  order,
                  publication,
                  "",
                  sourceFilter(event.target.value),
                );
              }}
            >
              <option value="">All sources</option>
              <option value="pending">Needs extraction</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
            <span>Sort</span>
            <select
              aria-label="Sort sources"
              className="pc-select w-auto! min-h-[32px]! py-1! text-xs!"
              value={order}
              onChange={(event) => {
                location.hash = sourceDirectoryHref(
                  0,
                  sourceOrder(event.target.value),
                  publication,
                  "",
                  filter,
                );
              }}
            >
              <option value="newest">Recently added</option>
              <option value="oldest">Oldest first</option>
              <option value="title">Name A–Z</option>
            </select>
          </label>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="pc-card p-4 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] flex items-center justify-between gap-3 flex-wrap text-sm"
        >
          <span>{error}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry
          </Button>
        </div>
      ) : (
        <>
          {(safeOffset > 0 ||
            more ||
            (total !== null && total > SOURCE_PAGE_SIZE)) &&
            pager}

          <div className="atlas-table-wrap">
            <table className="atlas-table">
              <caption className="sr-only">Sources in this space</caption>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col" className="hidden sm:table-cell">
                    Source date
                  </th>
                  <th scope="col" className="hidden md:table-cell">
                    Added
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <a
                            href={sourceDirectoryHref(
                              safeOffset,
                              order,
                              publication,
                              row.id,
                              filter,
                            )}
                            className="font-medium text-[var(--pc-text)] hover:text-[var(--pc-accent)] hover:underline no-underline break-words"
                          >
                            {row.title}
                          </a>
                          {row.renditions === 0 && (
                            <strong
                              className="pc-chip pc-chip--warn"
                              title="No extracted text yet: the agent converts this original and runs pocketcontext extract"
                            >
                              Needs extraction
                            </strong>
                          )}
                        </div>
                        <span
                          title={row.original_name}
                          className="block text-xs font-mono text-[var(--pc-text-muted)] break-all"
                        >
                          {row.original_name}
                        </span>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell whitespace-nowrap text-xs text-[var(--pc-text-muted)] tabular-nums">
                      {row.source_date || "—"}
                    </td>
                    <td className="hidden md:table-cell whitespace-nowrap text-xs text-[var(--pc-text-muted)] tabular-nums">
                      {row.created.slice(0, 10) || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!pending && !rows.length && (
            <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
              {safeOffset ? (
                <>
                  This page is empty.{" "}
                  <a
                    href={sourceDirectoryHref(
                      0,
                      order,
                      publication,
                      "",
                      filter,
                    )}
                    className="text-[var(--pc-accent)] font-medium hover:underline"
                  >
                    Return to the first page
                  </a>
                  .
                </>
              ) : filter ? (
                "Every source in this space has extracted text."
              ) : (
                "No sources yet. Ingest an original to add evidence to this space."
              )}
            </p>
          )}

          {rows.length > 15 && (
            <div className="flex justify-center pt-1">
              <a
                className="pc-btn pc-btn--ghost pc-btn--sm"
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  heading.current?.focus();
                  document.getElementById("reader")?.scrollTo(0, 0);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                <ArrowUp size={13} aria-hidden="true" />
                Back to page controls ↑
              </a>
            </div>
          )}
        </>
      )}
    </section>
  );
}
