import { spaceLink } from "./spaceLinks";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Copy, Download, FileText, Link2 } from "lucide-react";
import { api, pb, query } from "./api";
import { AgentTextSource } from "./AgentTextSource";
import { EvidenceExcerpt } from "./EvidenceExcerpt";
import { SourceContent } from "./SourceContent";
import type { Passage, Source } from "./types";
import { Button } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

export type EvidenceCollection = "sources" | "passages";
export function evidenceHref(
  collection: EvidenceCollection,
  id = "",
  term = "",
  publication = "",
  offset = 0,
  passage = "",
) {
  const params = new URLSearchParams();
  if (term) params.set("q", term);
  if (offset) params.set("offset", String(offset));
  if (publication) params.set("publication", publication);
  if (passage) params.set("passage", passage);
  return spaceLink(
    `#/${collection}/${encodeURIComponent(id)}${params.size ? `?${params}` : ""}`,
  );
}

/** Immutable source link retaining the exact cited passage identity. */
export function sourcePassageHref(
  sourceId: string,
  passageId: string,
  publication = "",
) {
  return evidenceHref("sources", sourceId, "", publication, 0, passageId);
}

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
/** Only a source with a `text` rendition is a verified UTF-8 original to preview. */
const textual = (source: { text_renditions: number }) =>
  Number.isSafeInteger(source.text_renditions) && source.text_renditions > 0;

type Row = {
  id: string;
  title: string;
  body?: string;
  locator?: string;
  kind?: string;
  source_id?: string;
  original_name?: string;
  source_date?: string;
};

export default function EvidenceBrowser({
  space,
  collection,
  id,
  term,
  publication,
  offset,
  navigation,
  onTitleChange,
  passage = "",
  sourceOrder = "newest",
  sourceFilter = "",
}: {
  space: string;
  collection: EvidenceCollection;
  id: string;
  term: string;
  publication: string;
  offset: number;
  navigation: HTMLElement | null;
  onTitleChange?: (title: string) => void;
  passage?: string;
  sourceOrder?: string;
  sourceFilter?: string;
}) {
  const [cited, setCited] = useState<{
    key: string;
    value: Passage | null;
  } | null>(null);
  const actionEpoch = useRef(0);
  const sourceToken = useRef("");
  useEffect(() => {
    actionEpoch.current++;
    return () => {
      actionEpoch.current++;
    };
  }, [space, collection, id]);

  const [authEpoch, setAuthEpoch] = useState(0);
  useEffect(
    () => pb.authStore.onChange(() => setAuthEpoch((value) => value + 1)),
    [],
  );

  const [preview, setPreview] = useState<{
    source: string;
    token: string;
    text?: string;
    error?: string;
  } | null>(null);
  const viewKey = `${space}:${authEpoch}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [source, setSource] = useState<
    (Source & { text_renditions: number }) | null
  >(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    onTitleChange?.("");
    sourceToken.current = "";
    setBusy(true);
    setError("");
    setRows([]);
    setSelected(null);
    setSource(null);
    setPreview(null);
    const timer = setTimeout(
      () =>
        void (async () => {
          try {
            const base =
              collection === "sources"
                ? "SELECT s.id, s.title, s.original_name, s.source_date FROM sources s"
                : "SELECT p.id, s.title, p.locator, p.body, r.kind, s.id AS source_id FROM passages p JOIN renditions r ON r.id=p.rendition JOIN sources s ON s.id=r.source";
            const key = collection === "sources" ? "s.id" : "p.id";
            const inSpace = `${collection === "sources" ? "s" : "p"}.space=${literal(space)}`;
            const fields =
              collection === "sources"
                ? "s.title || ' ' || s.original_name || ' ' || s.id"
                : "s.title || ' ' || p.locator || ' ' || p.body || ' ' || p.id || ' ' || s.id";
            const found =
              collection === "sources" && id
                ? []
                : await query<Row>(
                    `${base.replace("p.locator, p.body,", "p.locator,")} WHERE ${inSpace} AND instr(lower(${fields}), lower(${literal(term)}))>0 ORDER BY ${key} LIMIT 21 OFFSET ${offset}`,
                  );
            const record = id
              ? (
                  await query<Row>(
                    `${base} WHERE ${inSpace} AND ${key}=${literal(id)} LIMIT 1`,
                  )
                )[0]
              : null;
            const original = record
              ? (
                  await query<Source & { text_renditions: number }>(
                    `SELECT id,title,original_name,original,media_type,source_date,sha256,(SELECT count(*) FROM renditions r WHERE r.source=sources.id AND r.space=sources.space AND r.kind='text') AS text_renditions FROM sources WHERE space=${literal(space)} AND id=${literal(record.source_id || record.id)} LIMIT 1`,
                  )
                )[0]
              : null;
            if (active) {
              setLoadedKey(viewKey);
              sourceToken.current = pb.authStore.token;
              setRows(found.slice(0, 20));
              setMore(found.length > 20);
              setSelected(record || null);
              onTitleChange?.(record?.title || "");
              setSource(original || null);
            }
          } catch (e) {
            if (active)
              setError(
                e instanceof Error ? e.message : "Unable to load evidence",
              );
          } finally {
            if (active) setBusy(false);
          }
        })(),
      200,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [space, collection, id, term, offset, onTitleChange, authEpoch]);

  useEffect(() => {
    setPreview(null);
    if (
      collection !== "sources" ||
      !source ||
      source.id !== id ||
      !textual(source) ||
      sourceToken.current !== pb.authStore.token
    )
      return;
    const controller = new AbortController();
    const token = pb.authStore.token;
    let active = true;
    void api
      .sourceText(source, controller.signal)
      .then((text) => {
        if (active && token === pb.authStore.token)
          setPreview({ source: source.id, token, text });
      })
      .catch((error) => {
        if (
          active &&
          !controller.signal.aborted &&
          token === pb.authStore.token
        )
          setPreview({
            source: source.id,
            token,
            error:
              error instanceof Error
                ? error.message
                : "Unable to read the original.",
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [source, space, collection, id, authEpoch]);

  const citedKey = `${space}:${id}:${passage}:${authEpoch}`;
  useEffect(() => {
    setCited(null);
    if (!passage || collection !== "sources") return;
    if (!/^[a-z0-9]{15}$/.test(passage)) {
      setCited({ key: citedKey, value: null });
      return;
    }
    let active = true;
    void query<Passage>(
      `SELECT p.id,p.ordinal,p.locator,p.body,r.kind FROM passages p JOIN renditions r ON r.id=p.rendition WHERE p.id=${literal(passage)} AND p.space=${literal(space)} AND r.space=${literal(space)} AND r.source=${literal(id)} LIMIT 1`,
    )
      .then((rows) => {
        if (active) setCited({ key: citedKey, value: rows[0] ?? null });
      })
      .catch(() => {
        if (active) setCited({ key: citedKey, value: null });
      });
    return () => {
      active = false;
    };
  }, [space, id, collection, passage, authEpoch]);

  const visibleRows = loadedKey === viewKey ? rows : [];
  const recordLink = (row: Row) => (
    <a
      key={row.id}
      aria-current={row.id === id ? "page" : undefined}
      href={evidenceHref(collection, row.id, term, publication, offset)}
      className={`block px-2.5 py-2 rounded-lg text-xs no-underline transition-colors ${
        row.id === id
          ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] font-medium"
          : "text-[var(--pc-text)] hover:bg-[var(--pc-surface-subtle)]"
      }`}
    >
      <span className="block truncate">{row.title}</span>
      {row.locator && (
        <small className="block text-[11px] text-[var(--pc-text-muted)] truncate mt-0.5">
          {row.locator}
        </small>
      )}
    </a>
  );

  const results = (
    <div className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        className="w-full"
        onClick={() =>
          void navigator.clipboard
            .writeText(
              new URL(
                evidenceHref(collection, "", term, publication, offset),
                location.href,
              ).href,
            )
            .then(() => toast({ title: "Search link copied" }))
            .catch(() => setError("Unable to copy link"))
        }
      >
        <Copy size={13} aria-hidden="true" />
        Copy search link
      </Button>

      {selected &&
        loadedKey === viewKey &&
        !visibleRows.some((row) => row.id === id) && (
          <nav
            className="space-y-0.5 pb-2 border-b border-[var(--pc-border)]"
            aria-label="Current evidence record"
          >
            {recordLink(selected)}
          </nav>
        )}

      <nav className="space-y-0.5" aria-label="Evidence records">
        {visibleRows.map(recordLink)}
      </nav>

      {!busy && !visibleRows.length && (
        <p className="text-xs text-[var(--pc-text-muted)] px-2 m-0">
          No matches.
        </p>
      )}

      {(offset > 0 || more) && (
        <nav
          className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--pc-border)]"
          aria-label="Evidence result pages"
        >
          {offset > 0 && (
            <a
              className="pc-btn pc-btn--ghost pc-btn--sm"
              href={evidenceHref(
                collection,
                id,
                term,
                publication,
                Math.max(0, offset - 20),
              )}
            >
              Previous
            </a>
          )}
          {more && (
            <a
              className="pc-btn pc-btn--ghost pc-btn--sm"
              href={evidenceHref(
                collection,
                id,
                term,
                publication,
                offset + 20,
              )}
            >
              Next
            </a>
          )}
        </nav>
      )}
    </div>
  );

  return (
    <section className="evidence-record space-y-5" aria-busy={busy}>
      {collection === "sources" && id && (
        <a
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--pc-accent)] hover:underline no-underline"
          href={`${evidenceHref("sources", "", term, publication, offset)}${evidenceHref("sources", "", term, publication, offset).includes("?") ? "&" : "?"}order=${encodeURIComponent(sourceOrder)}${sourceFilter === "pending" ? "&filter=pending" : ""}`}
        >
          ← {term ? "Back to search results" : "All sources"}
        </a>
      )}

      {!id && (
        <header className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight m-0">
            {collection === "sources" ? "Sources" : "Passages"}
          </h1>
          <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
            Original evidence, including sources not yet cited in a published
            page.
          </p>
        </header>
      )}

      {error && (
        <p
          role="alert"
          className="pc-card p-3.5 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] text-sm m-0"
        >
          {error}
        </p>
      )}

      {id ? (
        selected?.id === id && loadedKey === viewKey ? (
          <article className="space-y-5 max-w-[78ch]">
            <header className="space-y-2">
              <span className="pc-chip pc-chip--accent uppercase tracking-wider">
                {collection === "sources" ? "Original source" : "Source passage"}
              </span>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight leading-tight m-0">
                {selected.title}
              </h1>
              {selected.locator && (
                <p className="text-sm text-[var(--pc-text-muted)] m-0">
                  {selected.locator}
                </p>
              )}
            </header>

            <div
              className="flex items-center gap-2 flex-wrap"
              role="group"
              aria-label="Record actions"
            >
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(
                      new URL(
                        evidenceHref(collection, id, "", "", 0, passage),
                        location.href,
                      ).href,
                    )
                    .then(() => toast({ title: "Record link copied" }))
                    .catch(() => setError("Unable to copy link"))
                }
              >
                <Link2 size={13} aria-hidden="true" />
                Copy record link
              </Button>
              {source && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const token = pb.authStore.token,
                      epoch = actionEpoch.current;
                    void api
                      .originalURL(source)
                      .then((url) => {
                        if (
                          epoch === actionEpoch.current &&
                          pb.authStore.isValid &&
                          token === pb.authStore.token
                        )
                          window.location.assign(url);
                      })
                      .catch((e) => setError(String(e)));
                  }}
                >
                  <Download size={13} aria-hidden="true" />
                  Download original
                </Button>
              )}
              {collection === "sources" && (
                <a
                  className="pc-btn pc-btn--ghost pc-btn--sm"
                  href={evidenceHref("passages", "", selected.id, publication)}
                >
                  <FileText size={13} aria-hidden="true" />
                  View source passages
                </a>
              )}
            </div>

            {collection === "sources" && source && !textual(source) && (
              <AgentTextSource
                key={`${source.id}:${authEpoch}`}
                space={space}
                source={source}
                publication={publication}
                cited={cited?.key === citedKey ? cited.value : null}
                citedRequested={Boolean(passage)}
                citedLoading={Boolean(passage) && cited?.key !== citedKey}
              />
            )}

            {collection === "sources" && source && textual(source) && (
              <div>
                {preview?.source !== source.id ||
                preview.token !== pb.authStore.token ? (
                  <p role="status" className="text-sm text-[var(--pc-text-muted)]">
                    Reading original…
                  </p>
                ) : preview.error ? (
                  <p
                    className="pc-card p-4 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] text-sm m-0"
                    role="status"
                  >
                    {preview.error}
                  </p>
                ) : (
                  <SourceContent
                    key={`${source.id}:${passage}`}
                    text={preview.text || ""}
                    source={source}
                    passage={cited?.key === citedKey ? cited.value : null}
                    passageRequested={Boolean(passage)}
                    passageLoading={Boolean(passage) && cited?.key !== citedKey}
                  />
                )}
              </div>
            )}

            {selected.body && (
              <EvidenceExcerpt
                body={selected.body}
                source={source || undefined}
                kind={selected.kind}
              />
            )}

            {selected.source_id && (
              <p className="text-sm m-0">
                <a
                  href={sourcePassageHref(
                    selected.source_id,
                    selected.id,
                    publication,
                  )}
                  className="text-[var(--pc-accent)] font-medium hover:underline"
                >
                  Source: {selected.title}
                </a>
              </p>
            )}

            <details className="evidence-details pc-card group overflow-hidden">
              <summary className="flex items-center gap-2 px-4 py-3 text-sm font-medium cursor-pointer list-none select-none hover:bg-[var(--pc-surface-subtle)]/50">
                <ChevronRight
                  size={14}
                  className="text-[var(--pc-text-muted)] transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
                <span>Record details</span>
              </summary>
              <dl className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-x-4 gap-y-2 px-4 py-3 border-t border-[var(--pc-border)] text-xs m-0">
                <dt className="text-[var(--pc-text-muted)] font-medium">
                  Record ID
                </dt>
                <dd className="m-0 font-mono break-all">{selected.id}</dd>
                {source && (
                  <>
                    <dt className="text-[var(--pc-text-muted)] font-medium">
                      Original file
                    </dt>
                    <dd className="m-0 break-all">{source.original_name}</dd>
                    <dt className="text-[var(--pc-text-muted)] font-medium">
                      Format
                    </dt>
                    <dd className="m-0 font-mono">{source.media_type}</dd>
                    {source.source_date && (
                      <>
                        <dt className="text-[var(--pc-text-muted)] font-medium">
                          Source date
                        </dt>
                        <dd className="m-0">{source.source_date}</dd>
                      </>
                    )}
                    <dt className="text-[var(--pc-text-muted)] font-medium">
                      SHA-256
                    </dt>
                    <dd className="m-0 font-mono break-all">{source.sha256}</dd>
                  </>
                )}
              </dl>
            </details>
          </article>
        ) : (
          !busy && (
            <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
              Record unavailable.
            </p>
          )
        )
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {publication
              ? "All original evidence in this space; this list is not limited to the historical publication."
              : "Select an original to read it here."}
          </p>
          <nav
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            aria-label={
              collection === "sources"
                ? "Sources in this space"
                : "Passages in this space"
            }
          >
            {visibleRows.map((row) => (
              <a
                key={row.id}
                href={evidenceHref(
                  collection,
                  row.id,
                  term,
                  publication,
                  offset,
                )}
                className="pc-card p-4 flex flex-col gap-1 no-underline hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 transition-colors"
              >
                <strong className="text-sm font-semibold text-[var(--pc-text)]">
                  {row.title}
                </strong>
                {row.original_name && (
                  <span className="text-xs font-mono text-[var(--pc-text-muted)] break-all">
                    {row.original_name}
                  </span>
                )}
                {row.locator && (
                  <span className="text-xs text-[var(--pc-text-muted)]">
                    {row.locator}
                  </span>
                )}
                {row.source_date && (
                  <small className="text-[11px] text-[var(--pc-text-muted)] tabular-nums">
                    {row.source_date}
                  </small>
                )}
              </a>
            ))}
          </nav>
          {!busy && !visibleRows.length && (
            <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
              No {term ? "matching " : ""}
              {collection} in this space.
            </p>
          )}
          {(offset > 0 || more) && (
            <nav
              className="flex items-center gap-2"
              aria-label="Source list pages"
            >
              {offset > 0 && (
                <a
                  className="pc-btn pc-btn--secondary pc-btn--sm"
                  href={evidenceHref(
                    collection,
                    "",
                    term,
                    publication,
                    Math.max(0, offset - 20),
                  )}
                >
                  Previous {collection}
                </a>
              )}
              {more && (
                <a
                  className="pc-btn pc-btn--secondary pc-btn--sm"
                  href={evidenceHref(
                    collection,
                    "",
                    term,
                    publication,
                    offset + 20,
                  )}
                >
                  Next {collection}
                </a>
              )}
            </nav>
          )}
        </div>
      )}
      {collection === "passages" &&
        (navigation ? createPortal(results, navigation) : id ? results : null)}
    </section>
  );
}
