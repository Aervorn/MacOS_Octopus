import { useEffect, useRef } from "react";
import { useTr } from "../i18n";

/** Fenêtre de confirmation modale (élément <dialog> natif : clavier et Échap gérés). */
export function ConfirmDialog({ open, title, message, confirmLabel, onConfirm, onCancel }: {
  open: boolean; title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void;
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
    <dialog ref={ref} className="dialog" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <h2>{title}</h2>
      <p>{message}</p>
      <div className="dialog-buttons">
        <button className="button" onClick={onCancel} autoFocus>{tr("Annuler")}</button>
        <button className="button danger" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </dialog>
  );
}
