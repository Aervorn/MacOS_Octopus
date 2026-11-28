import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import type { MoleStatus } from "../../lib/mole";
import * as fmt from "../../lib/format";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";

type Snapshot = { name: string; dateStamp: string };

/** « 2026-11-06-120015 » → date locale */
function stampDate(stamp: string): Date | null {
  const m = stamp.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** Instantanés locaux de Time Machine (portage de SnapshotsView.swift). */
export function SnapshotsView() {
  const { tr } = useTr();
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null);
  const [disk, setDisk] = useState<{ free: number; purgeable: number } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<"selection" | "all" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      setSnapshots(await invoke<Snapshot[]>("snapshots_list"));
    } catch (e) {
      setError(String(e));
    }
    // Espace libre et purgeable : mesurés par Mole
    invoke<MoleStatus>("mole_status").then((s) => {
      const root = s.disks?.find((d) => d.mount === "/");
      if (root?.total != null && root.used != null) setDisk({ free: root.total - root.used, purgeable: root.purgeable ?? 0 });
    }).catch(() => {});
  };
  useEffect(() => { reload(); }, []);

  const remove = async () => {
    const all = confirm === "all";
    const stamps = all ? [] : [...selected];
    setConfirm(null);
    setBusy(true);
    try {
      await invoke("snapshots_delete", { stamps, all });
      setSelected(new Set());
      await reload();
      setMessage(all ? tr("Tous les instantanés locaux ont été supprimés.") : stamps.length === 1 ? tr("Instantané supprimé.") : tr("{{0}} instantanés supprimés.", stamps.length));
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };

  const toggle = (stamp: string) => setSelected((s) => { const n = new Set(s); if (n.has(stamp)) n.delete(stamp); else n.add(stamp); return n; });

  return (
    <div className="page">
      <div className="ring-cards">
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Instantanés")}</span><strong>{snapshots ? snapshots.length : "—"}</strong></div></article>
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Espace libre")}</span><strong>{fmt.bytes(disk?.free)}</strong></div></article>
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Purgeable")}</span><strong className="muted">{fmt.bytes(disk?.purgeable)}</strong><span className="muted small">{tr("macOS le libère tout seul quand la place manque")}</span></div></article>
      </div>
      <div className="toolbar">
        <span className="muted small">
          {snapshots === null ? "" : snapshots.length === 0
            ? tr("Aucun instantané local : rien à supprimer.")
            : tr("Coche les instantanés à supprimer, ou supprime-les tous. Tes sauvegardes sur disque externe ne sont pas touchées.")}
        </span>
        <span className="grow" />
        {busy && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
        {snapshots && snapshots.length > 0 && (<>
          <button className="button danger-outline" disabled={selected.size === 0 || busy} onClick={() => setConfirm("selection")}>{tr("Supprimer la sélection")}</button>
          <button className="button danger-outline" disabled={busy} onClick={() => setConfirm("all")}>{tr("Tout supprimer")}</button>
        </>)}
      </div>
      {error && <ErrorBanner message={error} />}
      {message && <div className="notice">{message}</div>}
      {snapshots && snapshots.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th /><th>{tr("Date")}</th><th>{tr("Nom")}</th></tr></thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={s.name} onClick={() => toggle(s.dateStamp)}>
                  <td><input type="checkbox" checked={selected.has(s.dateStamp)} onChange={() => toggle(s.dateStamp)} onClick={(e) => e.stopPropagation()} aria-label={s.dateStamp} /></td>
                  <td>{fmt.dateTime(stampDate(s.dateStamp))}</td>
                  <td className="mono small">{s.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === "all" ? tr("Supprimer tous les instantanés locaux ?") : tr("Supprimer {{0}} instantanés ?", selected.size)}
        message={tr("Time Machine ne pourra plus restaurer ces états locaux. Tes sauvegardes sur disque externe ne sont pas touchées.")}
        confirmLabel={tr("Supprimer")}
        onConfirm={remove}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
