import { useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import {
  AGENT_TEXT_LABEL,
  isExactPassage,
  isMarkdownSource,
  verifySourceRange,
} from "./sourceRanges";
import type { Passage, Source } from "./types";

export function SourceContent({
  text,
  source,
  passage,
  passageRequested = false,
  passageLoading = false,
}: {
  text: string;
  source: Pick<Source, "id" | "media_type" | "original_name">;
  passage?: Pick<Passage, "id" | "body" | "locator" | "kind"> | null;
  passageRequested?: boolean;
  passageLoading?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const manualView = useRef(false);
  const [exact, setExact] = useState(false);
  const verified = useMemo(
    () => (passage ? verifySourceRange(text, passage) : null),
    [text, passage],
  );
  const markdown = isMarkdownSource(source);
  const shownText = verified?.text ?? text;

  useEffect(() => {
    manualView.current = false;
    setExact(false);
  }, [text, passage?.id]);

  useEffect(() => {
    if (!verified) return;
    const target = content.current?.querySelector<HTMLElement>(
      "[data-source-highlight]",
    );
    if (
      !manualView.current &&
      markdown &&
      !exact &&
      (!target ||
        content.current?.querySelector("[data-source-range-fallback]"))
    ) {
      setExact(true);
      return;
    }
    target?.scrollIntoView?.({ block: "center" });
  }, [verified, exact, markdown]);

  const plain = (
    <pre className="source-text">
      {verified ? (
        <>
          {shownText.slice(0, verified.range.start)}
          <mark className="source-highlight" data-source-highlight="true">
            {shownText.slice(verified.range.start, verified.range.end)}
          </mark>
          {shownText.slice(verified.range.end)}
        </>
      ) : (
        shownText
      )}
    </pre>
  );

  return (
    <div className="source-content space-y-4" ref={content}>
      {passageLoading ? (
        <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
          Checking cited passage…
        </p>
      ) : passageRequested && !verified ? (
        <p
          className="pc-card p-3.5 bg-[var(--pc-surface-subtle)] text-xs text-[var(--pc-text-muted)] m-0"
          role="status"
        >
          {!passage
            ? "This passage is unavailable for this original."
            : !isExactPassage(passage)
              ? `${AGENT_TEXT_LABEL}. Its locator refers to the agent's converted text, so no source range is highlighted.`
              : "This passage could not be verified against the original. No source range is highlighted."}
        </p>
      ) : null}

      {verified && (
        <div className="pc-card px-4 py-3 flex items-center justify-between gap-3 flex-wrap bg-[var(--pc-accent-soft)]/50 border-[var(--pc-accent)]/30">
          <p className="m-0 flex items-center gap-2 text-xs">
            <strong className="font-semibold text-[var(--pc-accent)]">
              Cited passage
            </strong>
            <span className="text-[var(--pc-text-muted)]">
              {passage?.locator}
            </span>
          </p>
          {markdown && (
            <div
              role="group"
              aria-label="Source reading view"
              className="pc-seg"
            >
              <button
                type="button"
                className="pc-seg-item"
                aria-pressed={!exact}
                onClick={() => {
                  manualView.current = true;
                  setExact(false);
                }}
              >
                Reading view
              </button>
              <button
                type="button"
                className="pc-seg-item"
                aria-pressed={exact}
                onClick={() => {
                  manualView.current = true;
                  setExact(true);
                }}
              >
                Exact source
              </button>
            </div>
          )}
        </div>
      )}

      {markdown && !exact ? (
        <div className="pc-card p-5 sm:p-6 markdown">
          <Markdown
            body={shownText}
            mode="source"
            highlight={verified?.range}
          />
        </div>
      ) : (
        plain
      )}

      {markdown && exact && verified && (
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          Exact source shows the full verified range, including Markdown syntax.
        </p>
      )}
    </div>
  );
}
