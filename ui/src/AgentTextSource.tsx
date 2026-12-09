import { useEffect, useState } from "react";
import { api, pb, query } from "./api";
import { evidenceHref } from "./EvidenceBrowser";
import { AgentTextLabel, EvidenceExcerpt } from "./EvidenceExcerpt";
import { AGENT_TEXT } from "./sourceRanges";
import type { Passage, Source } from "./types";
import { Button } from "./components/ui/primitives";

export const AGENT_PASSAGE_PAGE = 20;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function formatBytes(size: number | null | undefined): string {
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0)
    return "Unknown";
  if (size < 1024) return `${size.toLocaleString()} bytes`;
  const units = ["KiB", "MiB", "GiB"];
  let value = size / 1024,
    unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[unit]} (${size.toLocaleString()} bytes)`;
}

export interface AgentRendition {
  id: string;
  version_label: string;
  notes?: unknown;
  created: string;
}

export function renditionNotes(notes: unknown): {
  tool: string;
  conversion: string;
  original_sha256: string;
} {
  let value = notes;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  const field = (key: string) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? String((value as Record<string, unknown>)[key] ?? "")
      : "";
  return {
    tool: field("tool"),
    conversion: field("conversion"),
    original_sha256: field("original_sha256"),
  };
}

export function AgentTextSource({
  space,
  source,
  publication = "",
  cited,
  citedLoading = false,
  citedRequested = false,
}: {
  space: string;
  source: Source;
  publication?: string;
  cited?: Passage | null;
  citedLoading?: boolean;
  citedRequested?: boolean;
}) {
  const [size, setSize] = useState<number | null | undefined>(undefined);
  const [renditions, setRenditions] = useState<AgentRendition[] | null>(null);
  const [version, setVersion] = useState("");
  const [passages, setPassages] = useState<{
    rendition: string;
    rows: Passage[];
    more: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const token = pb.authStore.token;
    let active = true;
    void api
      .originalSize(source, controller.signal)
      .then((value) => {
        if (active && token === pb.authStore.token) setSize(value);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setSize(null);
      });
    void query<AgentRendition>(
      `SELECT id,version_label,notes,created FROM renditions WHERE space=${literal(space)} AND source=${literal(source.id)} AND kind='${AGENT_TEXT}' ORDER BY created DESC, id DESC LIMIT 50`,
    )
      .then((rows) => {
        if (!active) return;
        setRenditions(rows);
        setVersion(rows[0]?.id || "");
      })
      .catch((reason) => {
        if (!active) return;
        setRenditions([]);
        setError(
          reason instanceof Error
            ? reason.message
            : "Extracted text is unavailable.",
        );
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [space, source, cited?.id]);

  const load = (rendition: string, offset: number) => {
    let active = true;
    setBusy(true);
    setError("");
    void query<Passage>(
      `SELECT p.id,p.ordinal,p.locator,p.body FROM passages p JOIN renditions r ON r.id=p.rendition WHERE p.space=${literal(space)} AND r.space=${literal(space)} AND r.source=${literal(source.id)} AND r.kind='${AGENT_TEXT}' AND r.id=${literal(rendition)} ORDER BY p.ordinal LIMIT ${AGENT_PASSAGE_PAGE + 1} OFFSET ${offset}`,
    )
      .then((rows) => {
        if (!active) return;
        const page = rows
          .slice(0, AGENT_PASSAGE_PAGE)
          .map((row) => ({ ...row, kind: AGENT_TEXT }));
        setPassages((previous) => ({
          rendition,
          rows:
            offset && previous?.rendition === rendition
              ? [...previous.rows, ...page]
              : page,
          more: rows.length > AGENT_PASSAGE_PAGE,
        }));
      })
      .catch((reason) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "Extracted text is unavailable.",
          );
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  };

  useEffect(() => {
    setPassages(null);
    if (version) return load(version, 0);
  }, [version]);

  const selected = renditions?.find((item) => item.id === version);
  const provenance = renditionNotes(selected?.notes);
  const shown = passages?.rendition === version ? passages.rows : [];

  return (
    <div className="space-y-5">
      <section
        className="pc-card p-4 sm:p-5 space-y-3 bg-[var(--pc-surface-subtle)]/50"
        aria-label="Original file"
      >
        <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
          This original is not a text file, so it is not previewed here.
          Download it to open it in its own application.
        </p>
        <dl className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-x-4 gap-y-1.5 text-xs m-0">
          <dt className="text-[var(--pc-text-muted)] font-medium">Format</dt>
          <dd className="m-0 font-mono">{source.media_type || "Unknown"}</dd>
          <dt className="text-[var(--pc-text-muted)] font-medium">Size</dt>
          <dd className="m-0 tabular-nums">
            {size === undefined ? "Checking…" : formatBytes(size)}
          </dd>
          <dt className="text-[var(--pc-text-muted)] font-medium">
            Original file
          </dt>
          <dd className="m-0 break-all">{source.original_name}</dd>
        </dl>
      </section>

      {citedRequested &&
        (citedLoading ? (
          <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
            Checking cited passage…
          </p>
        ) : cited ? (
          <section
            className="pc-card p-4 space-y-3 border-[var(--pc-accent)]/40 bg-[var(--pc-accent-soft)]/30"
            aria-label="Cited passage"
          >
            <p className="m-0 flex items-center gap-2 text-xs">
              <strong className="font-semibold text-[var(--pc-accent)]">
                Cited passage
              </strong>
              <span className="text-[var(--pc-text-muted)]">
                {cited.locator}
              </span>
            </p>
            <EvidenceExcerpt
              body={cited.body}
              source={source}
              kind={cited.kind}
            />
          </section>
        ) : (
          <p
            className="pc-card p-3.5 text-xs text-[var(--pc-text-muted)] m-0"
            role="status"
          >
            This passage is unavailable for this original.
          </p>
        ))}

      {renditions === null ? (
        <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
          Checking extracted text…
        </p>
      ) : !renditions.length ? (
        !error && (
          <p
            className="pc-card p-4 text-xs text-[var(--pc-text-muted)] leading-relaxed m-0"
            role="status"
          >
            <strong className="pc-chip pc-chip--warn mr-2">
              Needs extraction
            </strong>
            No text has been extracted from this original yet. Your agent
            converts it and runs <code>pocketcontext extract</code>.
          </p>
        )
      ) : (
        <section
          className="space-y-4"
          aria-label="Agent-derived passages"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold tracking-tight m-0">
                Extracted text
              </h2>
              <AgentTextLabel />
            </div>
            <p className="text-xs text-[var(--pc-text-muted)] m-0">
              Passages come from text your agent produced from this original.
              Their locators refer to that text, not to the original file.
            </p>
          </div>

          <dl className="pc-card p-4 grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-xs m-0">
            <dt className="text-[var(--pc-text-muted)] font-medium self-center">
              Version
            </dt>
            <dd className="m-0">
              {renditions.length > 1 ? (
                <select
                  aria-label="Extracted text version"
                  className="pc-select w-auto! min-h-[30px]! py-1! text-xs!"
                  value={version}
                  onChange={(event) => setVersion(event.target.value)}
                >
                  {renditions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.version_label}
                    </option>
                  ))}
                </select>
              ) : (
                selected?.version_label
              )}
            </dd>
            {provenance.tool && (
              <>
                <dt className="text-[var(--pc-text-muted)] font-medium">
                  Converted by
                </dt>
                <dd className="m-0">{provenance.tool}</dd>
              </>
            )}
            {provenance.conversion && (
              <>
                <dt className="text-[var(--pc-text-muted)] font-medium">
                  Conversion
                </dt>
                <dd className="m-0">{provenance.conversion}</dd>
              </>
            )}
            {provenance.original_sha256 && (
              <>
                <dt className="text-[var(--pc-text-muted)] font-medium">
                  Converted from SHA-256
                </dt>
                <dd className="m-0 font-mono break-all">
                  {provenance.original_sha256}
                </dd>
              </>
            )}
          </dl>

          <ol className="agent-text-list space-y-3 list-none p-0 m-0">
            {shown.map((row) => (
              <li
                key={row.id}
                className={`pc-card p-4 space-y-2 ${
                  row.id === cited?.id
                    ? "cited border-[var(--pc-accent)] bg-[var(--pc-accent-soft)]/30"
                    : ""
                }`}
              >
                <a
                  className="inline-block text-xs font-medium text-[var(--pc-accent)] hover:underline"
                  href={evidenceHref("passages", row.id, "", publication)}
                >
                  {row.locator || `Passage ${row.ordinal}`}
                </a>
                <pre className="source-text">{row.body}</pre>
              </li>
            ))}
          </ol>

          {passages?.rendition === version && passages.more && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => load(version, shown.length)}
            >
              Load more passages
            </Button>
          )}
          {busy && (
            <p role="status" className="text-xs text-[var(--pc-text-muted)] m-0">
              Loading passages…
            </p>
          )}
        </section>
      )}
      {error && (
        <p
          role="alert"
          className="pc-card p-3.5 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] text-sm m-0"
        >
          {error}
        </p>
      )}
    </div>
  );
}
