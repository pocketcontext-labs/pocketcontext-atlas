import { useEffect, useRef, useState } from "react";
import { pb, SearchChangedError } from "./api";
import { SourceSearchForm } from "./SourceDirectory";
import {
  searchSources,
  sourceSearchHitHref,
  SourceSearchUnavailableError,
  type SourceSearchPage,
} from "./sourceSearchApi";
import { highlightSearchText, searchExcerpt } from "./searchText";
import { AgentTextLabel } from "./EvidenceExcerpt";
import { isAgentText } from "./sourceRanges";
import { Button } from "./components/ui/primitives";

function Highlight({ text, query }: { text: string; query: string }) {
  return highlightSearchText(text, query).map((part, n) =>
    part.match ? (
      <mark className="search-highlight" key={n}>
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

export default function SourceSearch({
  space,
  query,
  visible,
  epoch,
}: {
  space: string;
  query: string;
  visible: boolean;
  epoch: number;
}) {
  const [result, setResult] = useState<SourceSearchPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  const resultScope = useRef({ space, query, epoch });
  const matchesScope =
    resultScope.current.space === space &&
    resultScope.current.query === query &&
    resultScope.current.epoch === epoch;

  useEffect(
    () =>
      pb.authStore.onChange(() => {
        request.current++;
        setResult(null);
        setBusy(false);
        setError("");
        if (pb.authStore.isValid) setRetry((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    const own = ++request.current;
    resultScope.current = { space, query, epoch };
    setResult(null);
    setError("");
    setChanged(false);
    if (!space || !query.trim() || !visible) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      searchSources(space, query)
        .then((value) => {
          if (request.current === own) setResult(value);
        })
        .catch((reason) => {
          if (request.current !== own) return;
          setError(
            reason instanceof Error
              ? reason.message
              : "Source search unavailable. Please retry.",
          );
          setChanged(reason instanceof SearchChangedError);
        })
        .finally(() => {
          if (request.current === own) setBusy(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  }, [space, query, epoch, retry, visible]);

  const more = async () => {
    if (!result || busy) return;
    const own = ++request.current;
    setBusy(true);
    setError("");
    try {
      const next = await searchSources(
        space,
        query,
        result.hits.length,
        20,
        result.generation,
      );
      if (request.current !== own) return;
      if (
        next.generation !== result.generation ||
        next.hits.some((hit) => result.hits.some((old) => old.id === hit.id))
      )
        throw new SearchChangedError();
      setResult({ ...next, hits: [...result.hits, ...next.hits] });
    } catch (reason) {
      if (request.current !== own) return;
      if (
        reason instanceof SearchChangedError ||
        (reason instanceof SourceSearchUnavailableError &&
          reason.reason === "not-found")
      )
        setResult(null);
      setChanged(reason instanceof SearchChangedError);
      setError(
        reason instanceof Error
          ? reason.message
          : "Source search unavailable. Please retry.",
      );
    } finally {
      if (request.current === own) setBusy(false);
    }
  };

  const shown = matchesScope ? result : null;

  return (
    <section
      className="source-search space-y-5"
      hidden={!visible}
      aria-label="Source search results"
      aria-busy={busy}
    >
      <header className="space-y-1.5">
        <span className="pc-chip pc-chip--accent uppercase tracking-wider">
          Source evidence
        </span>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight m-0">
          Source search results
        </h1>
        <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
          Matches for “{query}” in source metadata and extracted text, including
          uncited sources.
        </p>
      </header>

      {visible && <SourceSearchForm term={query} />}

      <p
        className="text-xs font-medium text-[var(--pc-text-muted)] m-0 tabular-nums"
        role="status"
      >
        {busy
          ? "Searching…"
          : shown
            ? `${shown.hits.length}${shown.hasMore ? "+" : ""} sources`
            : ""}
      </p>

      {error && (
        <div
          role="alert"
          className="pc-card p-4 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] flex items-center justify-between gap-3 flex-wrap text-sm"
        >
          <span>{error}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (shown && !changed) void more();
              else setRetry((n) => n + 1);
            }}
          >
            {changed ? "Restart search" : "Retry search"}
          </Button>
        </div>
      )}

      {shown && !shown.hits.length && (
        <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
          No sources match. Try fewer or different words.
        </p>
      )}

      <ol className="search-results space-y-3 list-none p-0 m-0">
        {shown?.hits.map((hit) => (
          <li key={hit.id} className="pc-card p-4 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="pc-chip pc-chip--neutral uppercase tracking-wider">
                {hit.passage ? "EXTRACTED PASSAGE" : "SOURCE METADATA"}
              </span>
              {hit.passage && isAgentText(hit) && <AgentTextLabel />}
            </div>
            <h2 className="text-base font-semibold m-0">
              <a
                href={sourceSearchHitHref(space, hit)}
                aria-label={hit.title}
                className="text-[var(--pc-text)] hover:text-[var(--pc-accent)] hover:underline no-underline"
              >
                <Highlight text={hit.title} query={query} />
              </a>
            </h2>
            <p className="search-excerpt line-clamp-3 text-sm text-[var(--pc-text-muted)] m-0 leading-relaxed">
              <Highlight
                text={searchExcerpt(
                  hit.excerpt ||
                    [hit.original_name, hit.source_date]
                      .filter(Boolean)
                      .join(" · "),
                )}
                query={query}
              />
            </p>
            {hit.locator && (
              <small className="block text-xs text-[var(--pc-text-muted)]">
                {hit.locator}
              </small>
            )}
          </li>
        ))}
      </ol>

      {shown?.hasMore && !error && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void more()}
        >
          Load more results
        </Button>
      )}
    </section>
  );
}
