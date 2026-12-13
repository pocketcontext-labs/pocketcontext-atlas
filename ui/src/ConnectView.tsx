import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, type ConnectedApp, type ConnectionState } from "./api";
import CustomDomainSettings from "./CustomDomainSettings";
import WakeWatcherCard, { type WakeScopeOption } from "./WakeWatcherCard";
import { Button, Switch } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

export const CURSOR_CALLBACK_URI =
  "cursor://anysphere.cursor-mcp/oauth/callback";
export const SKILL_COMMAND = "./pocketcontext-atlas skill";

const MCP_TOOL_GROUPS = [
  {
    title: "Reading & search",
    tools: [
      {
        name: "search",
        desc: "Search published pages across the active space.",
      },
      {
        name: "search_sources",
        desc: "Search source metadata and extracted passages, including unpublished sources.",
      },
      {
        name: "get_page",
        desc: "Read a published page, its citations, and its exact publication.",
      },
      {
        name: "passages",
        desc: "Read source passages in ordinal order with locators and provenance.",
      },
      {
        name: "query",
        desc: "Run bounded read-only SQL over knowledge, history, and audit records.",
      },
      {
        name: "schema",
        desc: "Inspect the allowlisted SQL schema and query limits.",
      },
      {
        name: "get",
        desc: "Read one allowlisted knowledge record by ID.",
      },
      {
        name: "lint",
        desc: "Check published knowledge for structural maintenance issues.",
      },
    ],
  },
  {
    title: "Sources & ingestion",
    tools: [
      {
        name: "ingest_text",
        desc: "Store immutable UTF-8 notes and extract addressable passages.",
      },
      {
        name: "ingest_file",
        desc: "Store exact original file bytes (up to 4 MiB base64).",
      },
      {
        name: "extract",
        desc: "Record derived Markdown passages for a non-text source.",
      },
      {
        name: "pending",
        desc: "List sources still waiting for text extraction.",
      },
      {
        name: "original",
        desc: "Read a hash-verified source original (up to 4 MiB base64).",
      },
    ],
  },
  {
    title: "Authoring & publishing",
    tools: [
      {
        name: "stage",
        desc: "Stage cited page revisions from a JSON spec without publishing.",
      },
      {
        name: "check_run",
        desc: "Validate staged citations, links, home selection, and base revisions.",
      },
      {
        name: "publish",
        desc: "Publish a staged run atomically with expected_revision conflict checking.",
      },
      {
        name: "stage_home",
        desc: "Stage or clear the space home page selection.",
      },
      {
        name: "create",
        desc: "Create an allowlisted knowledge record.",
      },
      {
        name: "update",
        desc: "Update a mutable knowledge record with expected_revision.",
      },
      {
        name: "batch",
        desc: "Atomically submit up to 20 knowledge record POST/PATCH operations.",
      },
      {
        name: "new_id",
        desc: "Generate a fresh candidate record ID.",
      },
    ],
  },
  {
    title: "Spaces & workspace",
    tools: [
      {
        name: "list_spaces",
        desc: "List knowledge spaces and the default space.",
      },
      {
        name: "create_space",
        desc: "Create a named space or return its unique match.",
      },
      {
        name: "rename_space",
        desc: "Rename an existing space.",
      },
      {
        name: "archive_space",
        desc: "Archive a space while preserving its history.",
      },
      {
        name: "restore_space",
        desc: "Restore an archived space.",
      },
      {
        name: "default_space",
        desc: "Read the project's default space.",
      },
      {
        name: "set_default_space",
        desc: "Change the project's default space.",
      },
      {
        name: "whoami",
        desc: "Read the connected Atlas URL, selected space, and server version.",
      },
      {
        name: "custom_domain_get",
        desc: "Read this workspace's active Drop custom domain and management link.",
      },
    ],
  },
];

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function CopyBox({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast({ title: `${label} copied` });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({
        title: `Could not copy ${label.toLowerCase()}`,
        description: "Select the text and copy it manually.",
      });
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
      <code className="flex-1 min-w-0 break-all text-xs sm:text-sm font-mono text-[var(--pc-text)]">
        {value}
      </code>
      <Button
        variant="secondary"
        size="sm"
        className="shrink-0"
        onClick={() => void handleCopy()}
      >
        {copied ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <Copy size={14} aria-hidden="true" />
        )}
        <span className="atlas-copy-label">
          <span data-hidden={copied}>Copy</span>
          <span data-hidden={!copied}>Copied</span>
        </span>
      </Button>
    </div>
  );
}

function ConnectedAppsCard() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revokingId, setRevokingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await api.connectedApps();
      setApps(list);
    } catch (e) {
      setError(
        errorMessage(
          e,
          "Could not load connected apps. Refresh to try again.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRevoke = async (app: ConnectedApp) => {
    if (
      !window.confirm(
        `Disconnect "${app.name}"? It will lose MCP access immediately.`,
      )
    ) {
      return;
    }
    setRevokingId(app.id);
    setError("");
    try {
      await api.revokeConnectedApp(app.id);
      toast({ title: `${app.name} disconnected` });
      await load();
    } catch (e) {
      setError(
        errorMessage(e, `Could not disconnect ${app.name}. Try again.`),
      );
    } finally {
      setRevokingId("");
    }
  };

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-label="Connected apps"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck
              size={17}
              className="text-[var(--pc-accent)] shrink-0"
              aria-hidden="true"
            />
            <h2 className="text-base font-semibold m-0">Connected apps</h2>
          </div>
          <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
            Authorized OAuth clients that can read and update knowledge in every
            space through MCP.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && (
        <p
          role="alert"
          className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
        >
          {error}
        </p>
      )}

      {!error && loading && apps === null && (
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          Loading connected apps…
        </p>
      )}

      {!error && apps !== null && apps.length === 0 && (
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          No apps connected yet.
        </p>
      )}

      {apps && apps.length > 0 && (
        <ul className="divide-y divide-[var(--pc-border)] border-t border-[var(--pc-border)] m-0 p-0 list-none">
          {apps.map((app) => (
            <li
              key={app.id}
              className="py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-[var(--pc-text)] truncate">
                  {app.name}
                </div>
                <div className="text-xs text-[var(--pc-text-muted)]">
                  Connected{" "}
                  {new Date(app.created * 1000).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={revokingId === app.id}
                onClick={() => void handleRevoke(app)}
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MCPRedirectExceptionsCard() {
  const [revision, setRevision] = useState<number | undefined>(undefined);
  const [uris, setUris] = useState<string[] | null>(null);
  const [customInput, setCustomInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api
      .readMCPRedirectExceptions()
      .then((res) => {
        if (!active) return;
        setRevision(res.revision);
        setUris(res.mcp_redirect_exceptions);
      })
      .catch(() => {
        if (active) setUris([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (next: string[]): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      const res = await api.updateMCPRedirectExceptions(next, revision);
      setRevision(res.revision);
      setUris(res.mcp_redirect_exceptions);
      toast({
        title: "Desktop client settings saved",
        description: "Changes apply to new OAuth connections right away.",
      });
      return true;
    } catch (e) {
      setError(
        errorMessage(e, "Could not update desktop client callback settings."),
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (uris === null) return null;

  const cursorEnabled = uris.includes(CURSOR_CALLBACK_URI);
  const customUris = uris.filter((u) => u !== CURSOR_CALLBACK_URI);

  const toggleCursor = (checked: boolean) => {
    const next = checked
      ? [...uris.filter((u) => u !== CURSOR_CALLBACK_URI), CURSOR_CALLBACK_URI]
      : uris.filter((u) => u !== CURSOR_CALLBACK_URI);
    void save(next);
  };

  const addCustom = async () => {
    const trimmed = customInput.trim();
    if (!trimmed) return;
    if (uris.includes(trimmed)) {
      setCustomInput("");
      return;
    }
    if (await save([...uris, trimmed])) {
      setCustomInput("");
    }
  };

  const removeUri = (target: string) => {
    void save(uris.filter((u) => u !== target));
  };

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-label="Native desktop clients"
    >
      <div>
        <h2 className="text-base font-semibold m-0">Native desktop clients</h2>
        <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
          Some desktop apps use a private callback URI instead of localhost or
          HTTPS. Enable only the clients you use.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/50 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium">Allow Cursor desktop</div>
          <div className="text-xs text-[var(--pc-text-muted)] font-mono break-all mt-0.5">
            {CURSOR_CALLBACK_URI}
          </div>
        </div>
        <Switch
          checked={cursorEnabled}
          disabled={busy}
          aria-label="Allow Cursor desktop"
          onCheckedChange={toggleCursor}
        />
      </div>

      <details className="space-y-3" open={customUris.length > 0}>
        <summary className="text-sm font-medium cursor-pointer text-[var(--pc-text)] select-none">
          Custom callback URIs
        </summary>
        <div className="pt-2 space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={customInput}
              disabled={busy}
              placeholder="client://host/oauth/callback"
              aria-label="Custom callback URI"
              onChange={(e) => setCustomInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addCustom();
                }
              }}
              className="pc-input flex-1 min-w-[200px] font-mono text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || !customInput.trim()}
              onClick={() => void addCustom()}
            >
              <Plus size={14} aria-hidden="true" />
              Add
            </Button>
          </div>
          {customUris.length > 0 && (
            <ul className="space-y-2 m-0 p-0 list-none">
              {customUris.map((uri) => (
                <li
                  key={uri}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--pc-border)] px-3 py-2 text-xs"
                >
                  <code className="font-mono break-all">{uri}</code>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={`Remove ${uri}`}
                    onClick={() => removeUri(uri)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      {error && (
        <p
          role="alert"
          className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
        >
          {error}
        </p>
      )}
    </section>
  );
}

export default function ConnectView() {
  const [connection, setConnection] = useState<ConnectionState>({
    kind: "checking",
  });
  const [attempt, setAttempt] = useState(0);
  const [spaceScopes, setSpaceScopes] = useState<WakeScopeOption[]>([]);

  useEffect(() => {
    let active = true;
    api
      .listSpaces()
      .then((spaces) => {
        if (!active) return;
        setSpaceScopes(
          spaces
            .filter((s) => !s.archived)
            .map((s) => ({ id: s.id, label: s.name })),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setConnection({ kind: "checking" });
    api
      .connection()
      .then((next) => {
        if (active) setConnection(next);
      })
      .catch(() => {
        if (active) setConnection({ kind: "unknown" });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const totalTools = MCP_TOOL_GROUPS.reduce(
    (sum, group) => sum + group.tools.length,
    0,
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight m-0">
          Connect &amp; MCP
        </h1>
        <p className="text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
          Connect AI agents to PocketContext Atlas via Model Context Protocol
          (MCP) or the local CLI.
        </p>
      </div>

      {connection.kind === "checking" && (
        <section className="pc-card p-6">
          <p
            role="status"
            className="text-sm text-[var(--pc-text-muted)] m-0"
          >
            Checking how this PocketContext Atlas workspace is configured…
          </p>
        </section>
      )}

      {connection.kind === "unknown" && (
        <section className="pc-card p-6 space-y-3">
          <p role="alert" className="text-sm text-[var(--pc-danger)] m-0">
            Could not check whether remote MCP is enabled on this server.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAttempt((n) => n + 1)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </Button>
        </section>
      )}

      {connection.kind === "mcp" && (
        <>
          <section
            className="pc-card p-4 sm:p-6 space-y-4"
            aria-label="Remote MCP endpoint"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Plug
                    size={17}
                    className="text-[var(--pc-accent)] shrink-0"
                    aria-hidden="true"
                  />
                  <h2 className="text-base font-semibold m-0">
                    Remote MCP endpoint
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
                  Add this URL as a remote MCP server in Claude, ChatGPT,
                  Cursor, or Antigravity. OAuth 2.1 consent runs in your
                  browser.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setAttempt((n) => n + 1)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Refresh
              </Button>
            </div>

            <CopyBox value={connection.url} label="MCP URL" />

            <details className="group pt-2 border-t border-[var(--pc-border)]">
              <summary className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] cursor-pointer list-none select-none">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal size={13} aria-hidden="true" />
                  Available MCP tools ({totalTools})
                </span>
                <ChevronRight
                  size={14}
                  className="shrink-0 transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <div className="mt-3 space-y-4">
                {MCP_TOOL_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <h3 className="text-xs font-semibold text-[var(--pc-text)] m-0">
                      {group.title}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {group.tools.map((tool) => (
                        <div
                          key={tool.name}
                          className="rounded-lg border border-[var(--pc-border)] p-2.5 text-xs"
                        >
                          <code className="font-semibold text-[var(--pc-accent)]">
                            {tool.name}
                          </code>
                          <div className="text-[var(--pc-text-muted)] mt-0.5 leading-snug">
                            {tool.desc}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </section>

          <WakeWatcherCard scopes={spaceScopes} />
          <ConnectedAppsCard />
          <MCPRedirectExceptionsCard />

          {import.meta.env.VITE_DROP_WORKSPACE === "1" && (
            <section
              className="pc-card p-4 sm:p-6 space-y-3"
              aria-label="Custom domain"
            >
              <h2 className="text-base font-semibold m-0">Custom domain</h2>
              <CustomDomainSettings />
            </section>
          )}
        </>
      )}

      {connection.kind === "local" && (
        <>
          <section
            className="pc-card p-4 sm:p-6 space-y-4"
            aria-label="Local CLI connection"
          >
            <div className="flex items-center gap-2">
              <Terminal
                size={17}
                className="text-[var(--pc-accent)] shrink-0"
                aria-hidden="true"
              />
              <h2 className="text-base font-semibold m-0">Local CLI &amp; skill</h2>
            </div>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0">
              This workspace is running locally without remote MCP enabled.
              Install the Atlas CLI skill for your coding agent, or start the
              server with <code className="font-mono">--mcp</code> over HTTPS to
              enable remote OAuth MCP clients.
            </p>
            <CopyBox value={SKILL_COMMAND} label="Skill command" />
          </section>
          <WakeWatcherCard scopes={spaceScopes} />
        </>
      )}
    </div>
  );
}
