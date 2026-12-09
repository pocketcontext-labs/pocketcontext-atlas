import { Markdown } from "./Markdown";
import {
  AGENT_TEXT_LABEL,
  isAgentText,
  isMarkdownSource,
} from "./sourceRanges";
import type { Passage, Source } from "./types";

/** Marks evidence the user's agent derived from a non-text original. */
export function AgentTextLabel() {
  return (
    <p className="pc-chip pc-chip--info m-0">
      {AGENT_TEXT_LABEL}
    </p>
  );
}

export function EvidenceExcerpt({
  body,
  source,
  kind,
}: {
  body: string;
  source?: Pick<Source, "media_type" | "original_name">;
  kind?: Passage["kind"];
}) {
  const derived = isAgentText({ kind });
  const excerpt =
    !derived && isMarkdownSource(source) ? (
      <div className="pc-card p-4 markdown bg-[var(--pc-surface-subtle)]/50">
        <Markdown body={body} mode="source" />
      </div>
    ) : (
      <pre className="source-text">{body}</pre>
    );
  return derived ? (
    <div className="space-y-2">
      <AgentTextLabel />
      {excerpt}
    </div>
  ) : (
    excerpt
  );
}
