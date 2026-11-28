import { useEffect, useRef, type ReactNode } from "react";
import { useTr } from "../i18n";

/** Fenêtre modale de contenu (plist, aperçu…), fermée par Échap ou le bouton. */
export function Sheet({ open, title, children, actions, onClose }: {
  open: boolean; title: string; children: ReactNode; actions?: ReactNode; onClose: () => void;
}) {
  const { tr } = useTr();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="dialog sheet" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2>{title}</h2>
      <div className="sheet-body">{children}</div>
      <div className="dialog-buttons">
        {actions}
        <span className="grow" />
        <button className="button primary" onClick={onClose} autoFocus>{tr("Fermer")}</button>
      </div>
    </dialog>
  );
}
