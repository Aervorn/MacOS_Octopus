import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FileText, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import { useTr } from "../../i18n";
import { parseMoleDate, sessionCommand, sessionDuration, type MoleHistory, type MoleSession } from "../../lib/mole";
import * as fmt from "../../lib/format";
import { ErrorBanner } from "../../ui/Card";

/** Historique des opérations de Mole (portage de HistoryView.swift). */
export function HistoryView() {
  const { tr } = useTr();
  const [history, setHistory] = useState<MoleHistory | null>(null);
  const [tab, setTab] = useState<"sessions" | "deletions">("sessions");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setHistory(await invoke<MoleHistory>("mole_history", { limit: 200 }));
      setError(null);
    } catch (e) {
      setError(tr("Impossible de lire l'historique : {{0}}", String(e)));
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sessions = history?.sessions ?? [];
  const deletions = history?.deletions ?? [];

  return (
    <div className="page">
      <div className="toolbar">
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={tab === "sessions"} className={tab === "sessions" ? "selected" : ""} onClick={() => setTab("sessions")}>{tr("Opérations")}</button>
          <button role="tab" aria-selected={tab === "deletions"} className={tab === "deletions" ? "selected" : ""} onClick={() => setTab("deletions")}>{tr("Suppressions")}</button>
        </div>
        <span className="grow" />
        {loading && <span className="spinner dark" aria-label={tr("Chargement")} />}
        {history?.logs?.operations && (
          <button className="button" onClick={() => revealItemInDir(history.logs!.operations!)}><FileText size={14} aria-hidden="true" />{tr("Journal")}</button>
        )}
        <button className="button" onClick={load} disabled={loading}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} retryLabel={tr("Réessayer")} />}
      {!history && !error && <p className="loading">{tr("Lecture de l'historique…")}</p>}

      {history && tab === "sessions" && (sessions.length === 0 ? <p className="empty-state">{tr("Aucune opération")}</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Commande")}</th><th>{tr("Début")}</th><th>{tr("Durée")}</th><th className="num">{tr("Éléments")}</th><th className="num">{tr("Taille")}</th><th>{tr("Résultat")}</th></tr></thead>
            <tbody>
              {sessions.map((s, i) => (
                <tr key={i}>
                  <td className="mono">{sessionCommand(s)}</td>
                  <td>{fmt.dateTime(parseMoleDate(s.started_at))}</td>
                  <td>{fmt.duration(sessionDuration(s))}</td>
                  <td className="num">{fmt.integer(s.items)}</td>
                  <td className="num">{s.size ?? "—"}</td>
                  <td><SessionResult session={s} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {history && tab === "deletions" && (deletions.length === 0 ? <p className="empty-state">{tr("Aucune suppression")}</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Date")}</th><th>{tr("Élément")}</th><th className="num">{tr("Taille")}</th><th>{tr("Destination")}</th><th>{tr("État")}</th></tr></thead>
            <tbody>
              {deletions.map((d, i) => (
                <tr key={i}>
                  <td>{fmt.dateTime(parseMoleDate(d.timestamp))}</td>
                  <td title={d.path}><button className="link-button" onClick={() => revealItemInDir(d.path).catch(() => {})}>{d.path.split("/").pop()}</button></td>
                  <td className="num">{fmt.bytes(d.size_kb != null ? d.size_kb * 1024 : null)}</td>
                  <td>{d.mode === "trash"
                    ? <span className="with-icon"><Trash2 size={13} aria-hidden="true" />{tr("Corbeille")}</span>
                    : <span className="with-icon danger"><X size={13} aria-hidden="true" />{tr("Supprimé")}</span>}</td>
                  <td>{d.status === "ok" ? "OK" : d.status ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/** Résumé des actions d'une opération : supprimés, à la corbeille, ignorés, échecs. */
export function SessionResult({ session }: { session: MoleSession }) {
  const { tr } = useTr();
  const a = session.actions;
  const parts: [string, number | undefined][] = [
    [tr("supprimés"), a?.removed], [tr("à la corbeille"), a?.trashed], [tr("reconstruits"), a?.rebuilt], [tr("ignorés"), a?.skipped],
  ];
  const summary = parts.filter(([, n]) => (n ?? 0) > 0).map(([label, n]) => `${n} ${label}`).join(", ");
  const failures = (a?.failed ?? 0) + (session.failed_tasks ?? 0);
  return (
    <span className="with-icon">
      {failures > 0 && <span className="with-icon warn"><TriangleAlert size={13} aria-hidden="true" />{failures > 1 ? tr("{{0}} échecs", failures) : tr("1 échec")}</span>}
      <span>{summary || tr("Rien à faire")}</span>
    </span>
  );
}
