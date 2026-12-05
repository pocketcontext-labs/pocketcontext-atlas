import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import WorkspaceCopies from "./WorkspaceCopies";

export default function WorkspaceBackupMenu() {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    api.loginMode().then(mode => {
      if (active) setAvailable(mode === "email-code");
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (!available) return null;
  return <>
    <button type="button" onClick={() => { setOpen(true); dialog.current?.showModal(); }}>Backups</button>
    <dialog ref={dialog} aria-labelledby="workspace-backups" onClose={() => setOpen(false)}>
      {open && <WorkspaceCopies />}
      <button type="button" onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  </>;
}
