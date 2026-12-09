import { useEffect, useRef, useState } from "react";
import { HardDrive, RotateCcw } from "lucide-react";
import { pb } from "./api";
import { Button } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

type Copy = {
  id: string;
  created: string;
  bytes: number;
  remote: boolean;
  available: boolean;
};
type Inventory = { copies: Copy[]; funded: boolean };
const path = "/api/workspace/copies";

export default function WorkspaceCopies() {
  const [inventory, setInventory] = useState<Inventory>();
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pendingId = useRef("");

  async function refresh() {
    const next = await pb.send<Inventory>(path, {
      method: "GET",
      cache: "no-store",
    });
    setInventory(next);
    setSelected((previous) =>
      next.copies.some((item) => item.id === previous)
        ? previous
        : next.copies.find((item) => item.available)?.id || "",
    );
  }

  useEffect(() => {
    refresh().catch(() => setMessage("Could not load recovery copies."));
  }, []);

  async function run(restore: boolean) {
    setBusy(true);
    setMessage("");
    try {
      if (restore) {
        await pb.send(path + "/restore", {
          method: "POST",
          body: { id: selected, confirm: selected },
        });
        const msg =
          "Restore accepted. This workspace is restarting. Sign in again at this address.";
        setMessage(msg);
        toast({ title: "Restore accepted", description: msg });
        setConfirming(false);
      } else {
        pendingId.current ||= crypto.randomUUID().replaceAll("-", "");
        await pb.send(path, { method: "POST", body: { id: pendingId.current } });
        pendingId.current = "";
        await refresh();
        setMessage("Recovery copy saved and verified.");
        toast({ title: "Recovery copy saved and verified." });
      }
    } catch {
      setMessage(
        restore
          ? "Restore could not be confirmed. Reload and check this workspace before retrying."
          : "Copy could not be confirmed. Check storage and retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedCopy = inventory?.copies.find((item) => item.id === selected);

  return (
    <section aria-labelledby="workspace-backups" className="space-y-4">
      <div className="pc-card p-4 bg-[var(--pc-surface-subtle)]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <HardDrive size={15} className="text-[var(--pc-accent)] shrink-0" aria-hidden="true" />
            <span>Saved recovery copies</span>
          </div>
          {inventory && (
            <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
              {inventory.funded
                ? "New copies include records and attachments on this volume and in funded remote storage."
                : "New copies stay on this volume. A local-only copy cannot recover a lost host."}
            </p>
          )}
        </div>
        <Button
          variant="primary"
          size="sm"
          className="self-start sm:self-auto"
          disabled={busy || !inventory}
          onClick={() => void run(false)}
        >
          Create verified copy
        </Button>
      </div>

      {inventory?.copies.length ? (
        <div className="space-y-3">
          <label className="block space-y-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
            <span>Recovery copy</span>
            <select
              className="pc-select"
              value={selected}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                setConfirming(false);
              }}
            >
              {inventory.copies.map((item) => (
                <option disabled={!item.available} key={item.id} value={item.id}>
                  {new Date(item.created).toLocaleString()} ·{" "}
                  {!item.available
                    ? "Unavailable here"
                    : item.remote
                      ? "Funded backup"
                      : "Local only"}{" "}
                  · {Math.ceil(item.bytes / 1024)} KiB
                </option>
              ))}
            </select>
          </label>

          {confirming ? (
            <div className="rounded-xl border border-[var(--pc-danger)]/35 bg-[var(--pc-danger-soft)] p-3.5 space-y-3 text-xs">
              <p className="text-[var(--pc-text)] m-0 leading-relaxed">
                Replace the records and attachments in this workspace with the
                selected copy? Changes made since that copy will be removed.
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(true)}
                >
                  Replace workspace with this copy
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || !selectedCopy?.available}
              onClick={() => setConfirming(true)}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Review restore
            </Button>
          )}
        </div>
      ) : inventory ? (
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          No recovery copies saved yet.
        </p>
      ) : null}

      <p
        role="status"
        className="text-xs font-medium text-[var(--pc-accent)] m-0 min-h-[1rem]"
      >
        {busy ? "Working…" : message}
      </p>
    </section>
  );
}
