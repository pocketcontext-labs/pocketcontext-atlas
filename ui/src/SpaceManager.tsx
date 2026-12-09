import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal, X } from "lucide-react";
import { api, sessionGeneration, type Space } from "./api";
import { trapFocus } from "./readerControls";
import { Button } from "./components/ui/primitives";

function failure(error: unknown): string {
  const { status, response } = (error ?? {}) as {
    status?: number;
    response?: { message?: unknown };
  };
  if (status === 409)
    return "This changed elsewhere. The list now shows the latest details; please try again.";
  if (status === 404) return "This space no longer exists.";
  if (status === 403) return "Restore this archived space before changing it.";
  if (
    status === 400 &&
    typeof response?.message === "string" &&
    response.message
  )
    return response.message;
  return "Could not save the change. Please try again.";
}

export default function SpaceManager({
  selected,
  onChanged,
}: {
  selected?: string;
  onChanged: (destination?: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="pc-btn pc-btn--ghost pc-btn--sm px-2! py-1! text-xs!"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={12} aria-hidden="true" />
        Manage spaces
      </button>
      {open &&
        createPortal(
          <SpaceDialog
            selected={selected}
            onChanged={onChanged}
            onClose={() => {
              setOpen(false);
              requestAnimationFrame(() => trigger.current?.focus());
            }}
          />,
          document.body,
        )}
    </>
  );
}

function SpaceDialog({
  selected,
  onChanged,
  onClose,
}: {
  selected?: string;
  onChanged: (destination?: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const alive = useRef(true);
  const identity = useRef(sessionGeneration);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [editing, setEditing] = useState("");
  const [newName, setNewName] = useState("");
  const [archive, setArchive] = useState<Space | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = () => alive.current && identity.current === sessionGeneration;

  const reload = async () => {
    const rows = await api.listSpaces();
    if (active()) setSpaces(rows);
  };

  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
    void reload()
      .catch(() => {
        if (active()) setError("Could not load spaces. Close and try again.");
      })
      .finally(() => {
        if (active()) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
  }, []);

  const run = async (
    operation: () => Promise<{ id: string }>,
    success: string,
    navigate = false,
  ) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await operation();
      if (!active()) return;
      await reload();
      if (!active()) return;
      await onChanged(navigate ? result.id : undefined);
      if (!active()) return;
      setName("");
      setEditing("");
      setArchive(null);
      setNotice(success);
    } catch (e) {
      if (!active()) return;
      setError(failure(e));
      try {
        await reload();
      } catch {
        /* Keep the original failure visible. */
      }
      if (active()) {
        setArchive(null);
        setEditing("");
      }
    } finally {
      if (active()) setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="atlas-dialog"
      aria-labelledby="spaces-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={trapFocus}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        ) {
          onClose();
        }
      }}
    >
      <header className="atlas-dialog-head">
        <h2 id="spaces-title">Manage spaces</h2>
        <button
          type="button"
          className="pc-btn pc-btn--ghost pc-btn--icon"
          aria-label="Close space manager"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <div className="atlas-dialog-body space-y-4">
        <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0 leading-relaxed">
          Spaces keep separate sets of sources and pages apart. The default
          space opens whenever a link does not name one.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.createSpace(name.trim()), "Space created.", true);
          }}
          className="flex flex-col sm:flex-row sm:items-end gap-2.5"
        >
          <label className="flex-1 min-w-0 block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
            <span>New space name</span>
            <input
              autoFocus
              required
              maxLength={200}
              className="pc-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
          <Button
            variant="primary"
            type="submit"
            disabled={busy || loading || !name.trim()}
          >
            Create space
          </Button>
        </form>

        {error && (
          <p
            role="alert"
            className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
          >
            {error}
          </p>
        )}

        <p
          role="status"
          aria-live="polite"
          className="text-xs text-[var(--pc-accent)] m-0 min-h-[1rem]"
        >
          {busy ? "Saving…" : notice}
        </p>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--pc-text-muted)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          <span>Show archived spaces</span>
        </label>

        {loading ? (
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            Loading spaces…
          </p>
        ) : (
          <ul
            className="space-y-2 list-none p-0 m-0"
            aria-label="Spaces"
          >
            {spaces
              .filter((space) => showArchived || !space.archived)
              .map((space) => (
                <li
                  key={space.id}
                  className="pc-card p-3.5 space-y-3 bg-[var(--pc-surface-subtle)]/40"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <strong className="text-sm font-semibold text-[var(--pc-text)] truncate">
                        {space.name}
                      </strong>
                      <span className="inline-flex items-center gap-1.5 flex-wrap">
                        {space.is_default && (
                          <span className="space-badge pc-chip pc-chip--published">
                            Default
                          </span>
                        )}
                        {space.archived && (
                          <span className="pc-chip pc-chip--archived">
                            Archived
                          </span>
                        )}
                        {space.id === selected && (
                          <span className="pc-chip pc-chip--neutral">
                            Open now
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {space.id !== selected && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            void onChanged(space.id)
                              .then(onClose)
                              .catch(() =>
                                setError("Could not open this space."),
                              );
                          }}
                        >
                          Open
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setEditing(space.id);
                          setNewName(space.name);
                          setArchive(null);
                        }}
                      >
                        Rename
                      </Button>
                      {!space.is_default && !space.archived && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void run(
                              () => api.setDefaultSpace(space),
                              `“${space.name}” is now the default space.`,
                            )
                          }
                        >
                          Make default
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || space.is_default}
                        aria-describedby={
                          space.is_default ? "space-default-rule" : undefined
                        }
                        title={
                          space.is_default
                            ? "Make another space the default before archiving this one."
                            : undefined
                        }
                        onClick={() => {
                          if (space.archived)
                            void run(
                              () =>
                                api.updateSpace(space, { archived: false }),
                              "Space restored.",
                            );
                          else {
                            setArchive(space);
                            setEditing("");
                          }
                        }}
                      >
                        {space.archived ? "Restore" : "Archive"}
                      </Button>
                    </div>
                  </div>

                  {editing === space.id && (
                    <form
                      className="flex flex-col sm:flex-row sm:items-end gap-2 pt-2 border-t border-[var(--pc-border)]"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(
                          () =>
                            api.updateSpace(space, { name: newName.trim() }),
                          "Space renamed.",
                        );
                      }}
                    >
                      <label className="flex-1 min-w-0 block space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
                        <span>Space name</span>
                        <input
                          autoFocus
                          required
                          maxLength={200}
                          disabled={busy}
                          className="pc-input"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                        />
                      </label>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="primary"
                          size="sm"
                          type="submit"
                          disabled={busy || !newName.trim()}
                        >
                          Save name
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          disabled={busy}
                          onClick={() => setEditing("")}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}

                  {archive?.id === space.id && (
                    <div className="rounded-lg border border-[var(--pc-danger)]/30 bg-[var(--pc-danger-soft)] p-3 space-y-2.5 text-xs">
                      <p className="text-[var(--pc-text)] m-0 leading-relaxed">
                        Archive “{space.name}”? It leaves the space selector and
                        becomes read-only. Its sources, pages and links stay
                        readable; restore it here to make changes again.
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void run(
                              () => api.updateSpace(space, { archived: true }),
                              "Space archived. You can restore it using Show archived spaces.",
                            )
                          }
                        >
                          Confirm archive
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => setArchive(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
          </ul>
        )}

        <p
          className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0 pt-2 border-t border-[var(--pc-border)]"
          id="space-default-rule"
        >
          The default space cannot be archived; make another space the default
          first. Archived spaces must be restored before they can become the
          default. Archiving keeps every source, page and publication.
        </p>
      </div>
    </dialog>
  );
}
