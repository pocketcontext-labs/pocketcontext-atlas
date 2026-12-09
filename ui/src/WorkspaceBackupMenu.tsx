import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Globe, HardDriveDownload, X } from "lucide-react";
import { api } from "./api";
import CustomDomainSettings from "./CustomDomainSettings";
import WorkspaceCopies from "./WorkspaceCopies";
import { Button } from "./components/ui/primitives";

export default function WorkspaceBackupMenu() {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [domainOpen, setDomainOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const domainDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    api
      .loginMode()
      .then((mode) => {
        if (active) setAvailable(mode === "email-code");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [open]);

  useEffect(() => {
    if (domainOpen) domainDialog.current?.showModal();
    else if (domainDialog.current?.open) domainDialog.current.close();
  }, [domainOpen]);

  if (!available) return null;

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        title="Backups"
        onClick={() => setOpen(true)}
      >
        <HardDriveDownload size={15} aria-hidden="true" />
        <span>Backups</span>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Custom domain"
        title="Custom domain"
        onClick={() => setDomainOpen(true)}
      >
        <Globe size={15} aria-hidden="true" />
      </Button>

      {domainOpen &&
        createPortal(
          <dialog
            ref={domainDialog}
            className="atlas-dialog"
            aria-labelledby="workspace-custom-domain"
            onClose={() => setDomainOpen(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) setDomainOpen(false);
            }}
          >
            <header className="atlas-dialog-head">
              <h2 id="workspace-custom-domain">Custom domain</h2>
              <button
                type="button"
                className="pc-btn pc-btn--ghost pc-btn--icon"
                aria-label="Close"
                onClick={() => setDomainOpen(false)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="atlas-dialog-body">
              <CustomDomainSettings />
            </div>
          </dialog>,
          document.body,
        )}

      {open &&
        createPortal(
          <dialog
            ref={dialog}
            className="atlas-dialog"
            aria-labelledby="workspace-backups"
            onClose={() => setOpen(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) setOpen(false);
            }}
          >
            <header className="atlas-dialog-head">
              <h2 id="workspace-backups">Backup and restore</h2>
              <button
                type="button"
                className="pc-btn pc-btn--ghost pc-btn--icon"
                aria-label="Close"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="atlas-dialog-body">
              <WorkspaceCopies />
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
