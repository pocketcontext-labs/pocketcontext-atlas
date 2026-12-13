import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  BellRing,
  Check,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  Laptop,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  api,
  type WakeStatus,
  type WakeTokenResponse,
  type WakeWebhookStatus,
} from "./api";
import { Button, Switch } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

type WakeTab = "grok" | "local";
type RunnerId = "claude" | "codex" | "agy" | "exec";

export interface WakeScopeOption {
  id: string;
  label: string;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export default function WakeWatcherCard({
  scopes,
}: {
  scopes: WakeScopeOption[];
}) {
  const [tab, setTab] = useState<WakeTab>("grok");
  const [status, setStatus] = useState<WakeStatus | null>(null);
  const [webhook, setWebhook] = useState<WakeWebhookStatus | null>(null);

  // Grok Bot webhook state
  const [grokScope, setGrokScope] = useState("");
  const [webhookURL, setWebhookURL] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [showPrompt, setShowPrompt] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Local SSE watcher state
  const [localScope, setLocalScope] = useState("");
  const [runner, setRunner] = useState<RunnerId>("claude");
  const [customCmd, setCustomCmd] = useState(
    'echo "New Atlas source in space $WAKE_TOPIC (#$WAKE_SEQ)"',
  );
  const [tokenInfo, setTokenInfo] = useState<WakeTokenResponse | null>(null);
  const [loadingToken, setLoadingToken] = useState(false);
  const [testingRing, setTestingRing] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [localError, setLocalError] = useState("");

  const loadAll = useCallback(async () => {
    const [sRes, whRes] = await Promise.allSettled([
      api.wakeStatus(),
      api.wakeWebhookStatus(),
    ]);
    if (sRes.status === "fulfilled") setStatus(sRes.value);
    if (whRes.status === "fulfilled") {
      setWebhook(whRes.value);
      setGrokScope(whRes.value.topics?.[0] || "");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const wakeOrigin = (() => {
    const host = tokenInfo?.wake_host || status?.wake_host;
    if (host) return `https://${host}`;
    if (typeof window !== "undefined") return window.location.origin;
    return "http://127.0.0.1:8096";
  })();

  const selectedSpaceLabel =
    scopes.find((s) => s.id === grokScope)?.label || "";

  const grokPrompt = [
    `Set up a webhook routine on this Grok Bot for PocketContext Atlas (${wakeOrigin}) using the Atlas MCP connection already added to this bot.`,
    "",
    "When this webhook receives a JSON POST:",
    '- If "test" is true (or "event" is "test"): reply briefly confirming that the PocketContext Atlas webhook is connected and ready.',
    `- If "event" is "source.created"${selectedSpaceLabel ? ` (in space "${selectedSpaceLabel}")` : ""}: call pending to inspect sources waiting for extraction (or get on "record_id"), extract any pending originals if possible, and summarize what was added for me.`,
    "",
    "Important security rule: I will copy the Webhook URL and Webhook Secret directly from Grok into PocketContext Atlas in my browser. Never ask me to paste, print, or share the Webhook URL or Secret in chat or MCP.",
  ].join("\n");

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(grokPrompt);
      setPromptCopied(true);
      toast({ title: "Setup prompt copied" });
      window.setTimeout(() => setPromptCopied(false), 1800);
    } catch {
      toast({ title: "Could not copy prompt" });
    }
  };

  const errText = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

  const handleSaveWebhook = async (e: FormEvent) => {
    e.preventDefault();
    setSavingWebhook(true);
    setWebhookFeedback(null);
    try {
      const payload: {
        enabled?: boolean;
        url?: string;
        secret?: string;
        topics?: string[];
      } = {
        topics: grokScope ? [grokScope] : [],
      };
      if (webhookURL.trim()) payload.url = webhookURL.trim();
      if (webhookSecret.trim()) payload.secret = webhookSecret.trim();
      const willBeReady =
        (Boolean(webhookURL.trim()) || Boolean(webhook?.url_configured)) &&
        (Boolean(webhookSecret.trim()) || Boolean(webhook?.secret_configured));
      if (willBeReady) payload.enabled = true;

      const updated = await api.updateWakeWebhook(payload);
      setWebhook(updated);
      setWebhookURL("");
      setWebhookSecret("");
      toast({
        title: updated.enabled ? "Grok Bot webhook saved" : "Webhook settings updated",
      });
      setWebhookFeedback({
        kind: "ok",
        text: updated.enabled
          ? `Saved for ${updated.receiver_host}. Tap Send test to verify.`
          : "Saved. Paste both URL and secret to enable.",
      });
    } catch (err) {
      setWebhookFeedback({ kind: "error", text: errText(err, "Could not save webhook.") });
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleToggleWebhook = async (enabled: boolean) => {
    setSavingWebhook(true);
    setWebhookFeedback(null);
    try {
      const updated = await api.updateWakeWebhook({ enabled });
      setWebhook(updated);
      toast({ title: enabled ? "Grok Bot wake enabled" : "Grok Bot wake paused" });
    } catch (err) {
      setWebhookFeedback({ kind: "error", text: errText(err, "Could not update webhook.") });
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setWebhookFeedback(null);
    try {
      const res = await api.testWakeWebhook(grokScope || undefined);
      await loadAll();
      if (res.ok) {
        toast({ title: `Webhook connected (HTTP ${res.status_code})` });
        setWebhookFeedback({
          kind: "ok",
          text: `Connected — Grok received the test ping (HTTP ${res.status_code}).`,
        });
      } else {
        setWebhookFeedback({
          kind: "error",
          text: res.error || `Receiver returned HTTP ${res.status_code || "error"}.`,
        });
      }
    } catch (err) {
      setWebhookFeedback({ kind: "error", text: errText(err, "Test ping failed.") });
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleClearWebhook = async () => {
    if (!window.confirm("Remove the saved Grok Bot webhook URL and secret?")) {
      return;
    }
    setSavingWebhook(true);
    setWebhookFeedback(null);
    try {
      const updated = await api.updateWakeWebhook({ clear: true });
      setWebhook(updated);
      setWebhookURL("");
      setWebhookSecret("");
      setGrokScope("");
      toast({ title: "Webhook removed" });
    } catch (err) {
      setWebhookFeedback({ kind: "error", text: errText(err, "Could not remove webhook.") });
    } finally {
      setSavingWebhook(false);
    }
  };

  const generateLocalToken = async (rotate = false) => {
    setLoadingToken(true);
    setLocalError("");
    try {
      const res = await api.mintWakeToken({
        rotate,
        topics: localScope ? [localScope] : [],
      });
      setTokenInfo(res);
      if (rotate) toast({ title: "Wake token rotated" });
      await loadAll();
    } catch (err) {
      setLocalError(errText(err, "Could not generate wake token."));
    } finally {
      setLoadingToken(false);
    }
  };

  const sendLocalTest = async () => {
    setTestingRing(true);
    setLocalError("");
    try {
      const res = await api.testWakeRing(localScope || undefined);
      toast({
        title: `Doorbell rang (#${res.seq})`,
        description:
          res.subscribers > 0
            ? `Notified ${res.subscribers} connected watcher${res.subscribers === 1 ? "" : "s"}.`
            : "Sent to the doorbell stream (0 local watchers connected).",
      });
      await loadAll();
    } catch (err) {
      setLocalError(errText(err, "Could not send test ring."));
    } finally {
      setTestingRing(false);
    }
  };

  const localCommand = (() => {
    if (!tokenInfo) return "";
    const parts = [
      "pocketcontext-atlas watch",
      `--url ${shellQuote(wakeOrigin)}`,
      `--wake-token ${shellQuote(tokenInfo.token)}`,
      `--runner ${runner}`,
    ];
    if (localScope) parts.push(`--topic ${shellQuote(localScope)}`);
    if (runner === "exec" && customCmd.trim()) {
      parts.push(`--cmd ${shellQuote(customCmd.trim())}`);
    }
    return parts.join(" ");
  })();

  const copyLocalCommand = async () => {
    if (!localCommand) return;
    try {
      await navigator.clipboard.writeText(localCommand);
      setCopiedCmd(true);
      toast({ title: "Watcher command copied" });
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      toast({ title: "Could not copy command" });
    }
  };

  const liveCount = status?.subscribers_total ?? 0;
  const grokActive = Boolean(webhook?.enabled && webhook?.url_configured && webhook?.secret_configured);
  const webhookReady = Boolean(webhook?.url_configured && webhook?.secret_configured);

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-label="Wake agents automatically"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-lg bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center shrink-0">
            <BellRing size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold m-0">Wake agents automatically</h2>
              <span
                className={
                  grokActive || liveCount > 0
                    ? "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                    : "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)]"
                }
              >
                <Radio size={12} aria-hidden="true" />
                {grokActive
                  ? "Webhook active"
                  : liveCount > 0
                    ? `${liveCount} live`
                    : "Ready"}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
              Wake your agent whenever a new source is added to a space.
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => void loadAll()}
          aria-label="Refresh wake status"
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span className="hidden sm:inline">Refresh</span>
        </Button>
      </div>

      <div
        role="tablist"
        aria-label="Wake method"
        className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "grok"}
          onClick={() => setTab("grok")}
          className={
            tab === "grok"
              ? "inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--pc-surface)] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[var(--pc-text)] shadow-xs"
              : "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs sm:text-sm font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
          }
        >
          <Cloud size={14} aria-hidden="true" />
          Grok / Webhook
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "local"}
          onClick={() => setTab("local")}
          className={
            tab === "local"
              ? "inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--pc-surface)] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[var(--pc-text)] shadow-xs"
              : "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs sm:text-sm font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
          }
        >
          <Laptop size={14} aria-hidden="true" />
          Local agent
        </button>
      </div>

      {tab === "grok" && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3.5 space-y-2.5">
            <div className="text-sm font-medium text-[var(--pc-text)]">
              1. Create a webhook in your agent
            </div>
            <p className="text-xs text-[var(--pc-text-muted)]">
              Paste this prompt into Grok Bot or Cursor (after adding the MCP URL above).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void copyPrompt()}>
                {promptCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {promptCopied ? "Copied" : "Copy prompt"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowPrompt((v) => !v)}>
                {showPrompt ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                {showPrompt ? "Hide prompt" : "Show prompt"}
              </Button>
            </div>
            {showPrompt && (
              <pre className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface)] p-3 text-xs font-mono whitespace-pre-wrap break-words text-[var(--pc-text)]">
                {grokPrompt}
              </pre>
            )}
          </div>

          <form
            onSubmit={(e) => void handleSaveWebhook(e)}
            className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium text-[var(--pc-text)]">
                2. Webhook credentials
              </div>
              {webhookReady && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--pc-text-muted)]">
                    {webhook?.enabled ? "On" : "Paused"}
                  </span>
                  <Switch
                    checked={Boolean(webhook?.enabled)}
                    disabled={savingWebhook}
                    aria-label="Enable Grok Bot webhook"
                    onCheckedChange={(v) => void handleToggleWebhook(v)}
                  />
                </div>
              )}
            </div>

            <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Notify on</span>
              <select
                className="pc-select w-full min-w-0 text-base sm:text-sm text-[var(--pc-text)]"
                value={grokScope}
                onChange={(e) => setGrokScope(e.target.value)}
              >
                <option value="">Any space</option>
                {scopes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Webhook URL</span>
              <input
                type="url"
                value={webhookURL}
                onChange={(e) => setWebhookURL(e.target.value)}
                placeholder={
                  webhook?.url_configured
                    ? `Saved (${webhook.receiver_host})`
                    : "https://..."
                }
                autoComplete="off"
                className="pc-input w-full min-w-0 font-mono text-base sm:text-xs text-[var(--pc-text)]"
              />
            </label>

            <label className="block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Webhook Secret (Bearer token)</span>
              <input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder={
                  webhook?.secret_configured
                    ? "Saved (••••••••)"
                    : "Paste secret from Grok or Cursor"
                }
                autoComplete="new-password"
                className="pc-input w-full min-w-0 font-mono text-base sm:text-xs text-[var(--pc-text)]"
              />
            </label>

            <div className="flex items-center gap-2 pt-0.5">
              <Button type="submit" variant="primary" size="sm" disabled={savingWebhook}>
                {savingWebhook
                  ? "Saving…"
                  : webhookReady
                    ? "Save"
                    : "Save & enable"}
              </Button>
              {webhookReady && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testingWebhook}
                  onClick={() => void handleTestWebhook()}
                >
                  <Send size={14} aria-hidden="true" />
                  {testingWebhook ? "Sending…" : "Send test"}
                </Button>
              )}
              {webhookReady && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="ml-auto text-[var(--pc-text-muted)] hover:text-[var(--pc-danger)]"
                  disabled={savingWebhook}
                  onClick={() => void handleClearWebhook()}
                  title="Remove webhook"
                  aria-label="Remove webhook"
                >
                  <Trash2 size={15} aria-hidden="true" />
                </Button>
              )}
            </div>

            <p className="text-xs text-[var(--pc-text-muted)]">
              Stored privately for your account only — never exposed to MCP, SQL, or backups.
            </p>
          </form>

          {webhookFeedback && (
            <p
              role={webhookFeedback.kind === "error" ? "alert" : "status"}
              className={
                webhookFeedback.kind === "error"
                  ? "text-xs sm:text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
                  : "text-xs sm:text-sm rounded-lg px-3 py-2 bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] m-0"
              }
            >
              {webhookFeedback.text}
            </p>
          )}
        </div>
      )}

      {tab === "local" && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--pc-text-muted)]">
            Run a lightweight local watcher on your computer (Claude Code, Codex, Antigravity, or a
            custom command) — zero polling, and sleeping Drop apps stay asleep until a source arrives.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Trigger on</span>
              <select
                className="pc-select w-full min-w-0 text-base sm:text-sm text-[var(--pc-text)]"
                value={localScope}
                onChange={(e) => {
                  setLocalScope(e.target.value);
                  setTokenInfo(null);
                }}
              >
                <option value="">Any space</option>
                {scopes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[var(--pc-text-muted)]">Local agent</div>
              <div className="grid grid-cols-4 gap-1 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] p-1">
                {(
                  [
                    ["claude", "Claude"],
                    ["codex", "Codex"],
                    ["agy", "Agy"],
                    ["exec", "Custom"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRunner(id)}
                    className={
                      runner === id
                        ? "rounded-md bg-[var(--pc-surface)] px-2 py-1.5 text-xs font-semibold text-[var(--pc-text)] shadow-xs"
                        : "rounded-md px-2 py-1.5 text-xs font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {runner === "exec" && (
            <label className="block space-y-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Command to run on each new source</span>
              <input
                type="text"
                className="pc-input w-full min-w-0 font-mono text-base sm:text-xs text-[var(--pc-text)]"
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
                placeholder='echo "New source in $WAKE_TOPIC"'
              />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={loadingToken}
              onClick={() => void generateLocalToken(false)}
            >
              <Sparkles size={14} aria-hidden="true" />
              {tokenInfo ? "Regenerate" : "Get command"}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={testingRing}
              onClick={() => void sendLocalTest()}
            >
              <BellRing size={14} aria-hidden="true" />
              {testingRing ? "Ringing…" : "Test ring"}
            </Button>
            {tokenInfo?.rotatable && (
              <Button
                variant="ghost"
                size="sm"
                disabled={loadingToken}
                onClick={() => void generateLocalToken(true)}
              >
                Rotate token
              </Button>
            )}
          </div>

          {tokenInfo && localCommand && (
            <div className="space-y-2 pt-1">
              <div className="flex items-start justify-between gap-2 rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
                <code className="flex-1 min-w-0 break-all text-xs font-mono text-[var(--pc-text)] leading-relaxed">
                  {localCommand}
                </code>
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  onClick={() => void copyLocalCommand()}
                >
                  {copiedCmd ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copiedCmd ? "Copied" : "Copy"}
                </Button>
              </div>
              <p className="text-xs text-[var(--pc-text-muted)]">
                Doorbell events carry only opaque space IDs. Your agent calls{" "}
                <code className="font-mono">pending</code> / <code className="font-mono">extract</code>{" "}
                over MCP when woken.
              </p>
            </div>
          )}

          {localError && (
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
            >
              {localError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
