import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useTr } from "../i18n";

/** Fenêtre de formulaire : Annuler / bouton principal, Entrée pour valider, Échap pour fermer. */
export function Modal({ open, title, children, submitLabel, submitDisabled, danger, onSubmit, onCancel }: {
  open: boolean; title: string; children: ReactNode; submitLabel: string; submitDisabled?: boolean; danger?: boolean;
  onSubmit: () => void; onCancel: () => void;
}) {
  const { tr } = useTr();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!submitDisabled) onSubmit(); };

  return (
    <dialog ref={ref} className="dialog modal" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      {open && (
        <form onSubmit={submit}>
          <h2>{title}</h2>
          <div className="modal-body">{children}</div>
          <div className="dialog-buttons">
            <button type="button" className="button" onClick={onCancel}>{tr("Annuler")}</button>
            <button type="submit" className={`button ${danger ? "danger" : "primary"}`} disabled={submitDisabled}>{submitLabel}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
