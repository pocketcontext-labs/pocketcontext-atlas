import { useState, type ReactNode, type FormEvent } from "react";
import { ChevronRight, Folder, Plus } from "lucide-react";
import { Button } from "./components/ui/primitives";

export default function SpacesNavigation({
  space,
  spaces,
  onSpaceChange,
  onCreateSpace,
  spaceManagement,
  spaceList,
  setSpaceList,
}: {
  space?: string;
  spaces: { id: string; name: string; archived?: boolean }[];
  onSpaceChange: (id: string) => void;
  onCreateSpace: (name: string) => Promise<string>;
  spaceManagement: ReactNode;
  spaceList: boolean;
  setSpaceList: (visible: boolean) => void;
}) {
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [spaceDraft, setSpaceDraft] = useState("");
  const [savingSpace, setSavingSpace] = useState(false);
  const [spaceError, setSpaceError] = useState("");

  async function createSpace(event: FormEvent) {
    event.preventDefault();
    if (!spaceDraft.trim() || savingSpace) return;
    setSavingSpace(true);
    setSpaceError("");
    try {
      const id = await onCreateSpace(spaceDraft.trim());
      onSpaceChange(id);
      setSpaceDraft("");
      setCreatingSpace(false);
      setSpaceList(false);
    } catch {
      setSpaceError("Could not create the space. Please try again.");
    } finally {
      setSavingSpace(false);
    }
  }

  return (
    <div hidden={!spaceList} className="space-y-3">
      <nav
        hidden={!spaceList}
        className="flex items-center justify-between gap-2"
        aria-label="Workspace navigation"
      >
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={spaceList}
          disabled={savingSpace}
          onClick={() => setSpaceList(false)}
        >
          Spaces
        </Button>
        <Button
          variant="secondary"
          size="icon"
          aria-label="New space"
          title="New space"
          disabled={savingSpace}
          onClick={() => {
            setCreatingSpace(true);
            setSpaceError("");
          }}
        >
          <Plus size={15} />
        </Button>
      </nav>

      <section
        className="spaces-index space-y-2.5"
        data-visible={spaceList}
        inert={!spaceList}
        aria-label="Spaces list"
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
            Spaces
          </h2>
          {spaceManagement}
        </div>

        {creatingSpace && (
          <form
            onSubmit={createSpace}
            className="pc-card p-3 space-y-2.5 bg-[var(--pc-surface-subtle)]/60"
          >
            <label className="block space-y-1 text-xs font-medium">
              <span>Space name</span>
              <input
                autoFocus
                className="pc-input"
                value={spaceDraft}
                onChange={(e) => setSpaceDraft(e.target.value)}
                disabled={savingSpace}
              />
            </label>
            <div className="flex items-center gap-1.5">
              <Button
                variant="primary"
                size="sm"
                type="submit"
                disabled={!spaceDraft.trim() || savingSpace}
              >
                Create space
              </Button>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={savingSpace}
                onClick={() => setCreatingSpace(false)}
              >
                Cancel
              </Button>
            </div>
            {spaceError && (
              <p
                role="alert"
                className="text-xs rounded-md px-2.5 py-1.5 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
              >
                {spaceError}
              </p>
            )}
          </form>
        )}

        <div className="space-y-1">
          {spaces
            .filter((item) => !item.archived || item.id === space)
            .map((item) => {
              const active = item.id === space;
              return (
                <button
                  type="button"
                  key={item.id}
                  aria-current={active ? "page" : undefined}
                  disabled={savingSpace}
                  onClick={() => {
                    onSpaceChange(item.id);
                    setSpaceList(false);
                    setCreatingSpace(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm border-0 cursor-pointer transition-colors text-left ${
                    active
                      ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] font-semibold"
                      : "bg-transparent text-[var(--pc-text)] hover:bg-[var(--pc-surface-subtle)]"
                  }`}
                >
                  <Folder size={15} className="shrink-0 opacity-80" aria-hidden="true" />
                  <strong className="flex-1 truncate font-medium">
                    {item.name}
                  </strong>
                  <ChevronRight size={14} className="shrink-0 opacity-50" aria-hidden="true" />
                </button>
              );
            })}
        </div>
      </section>
    </div>
  );
}
