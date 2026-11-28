import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lock, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTr } from "../../i18n";
import { ErrorBanner } from "../../ui/Card";

export type HostsEntry = { id: number | null; address: string; names: string; comment: string; enabled: boolean };
type Row = HostsEntry & { key: string };

const isSystem = (e: HostsEntry) => e.names.split(/\s+/).some((n) => n === "localhost" || n === "broadcasthost");
/** Vérification rapide côté page ; Rust revérifie avant d'écrire. */
const looksLikeIp = (s: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(s.trim()) || (s.includes(":") && /^[0-9a-fA-F:.%a-z0-9]+$/.test(s.trim()));
const validNames = (s: string) => s.trim().length > 0 && s.trim().split(/\s+/).every((n) => /^[A-Za-z0-9._-]+$/.test(n));

let counter = 0;
const withKey = (e: HostsEntry): Row => ({ ...e, key: `r${counter++}` });

/** Éditeur de /etc/hosts (portage de la partie hosts de NetworkView.swift). */
export function HostsEditor() {
  const { tr } = useTr();
  const [base, setBase] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [original, setOriginal] = useState<Row[]>([]);
  const [mode, setMode] = useState<"list" | "text">("list");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    try {
      const content = await invoke<{ text: string; entries: HostsEntry[] }>("hosts_read");
      const list = content.entries.map(withKey);
      setBase(content.text);
      setText(content.text);
      setRows(list);
      setOriginal(list);
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => { reload(); }, []);

  const same = (a: HostsEntry, b: HostsEntry) => a.address === b.address && a.names === b.names && a.comment === b.comment && a.enabled === b.enabled;
  const changed = mode === "text"
    ? base !== null && text !== base
    : rows.length !== original.length || rows.some((r, i) => r.id !== original[i]?.id || !same(r, original[i]));
  const invalid = mode === "list" && rows.some((r) => !looksLikeIp(r.address) || !validNames(r.names));

  const update = (key: string, patch: Partial<HostsEntry>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setRows((rs) => [...rs, withKey({ id: null, address: "127.0.0.1", names: "", comment: "", enabled: true })]);
  const remove = (key: string) => setRows((rs) => rs.filter((r) => r.key !== key));
  const discard = () => { setRows(original); setText(base ?? ""); };

  const switchMode = (next: "list" | "text") => {
    if (next === mode) return;
    // Les changements non enregistrés d'un mode ne passent pas dans l'autre
    if (changed && !window.confirm(tr("Abandonner les changements non enregistrés ?"))) return;
    discard();
    setMode(next);
  };

  const save = async () => {
    if (base === null) return;
    setSaving(true);
    setMessage(null);
    try {
      const entries = rows.map(({ key: _key, ...e }) => e);
      await invoke("hosts_save", mode === "list" ? { base, entries } : { base, text });
      setMessage(tr("Enregistré (copie de l'ancien fichier : /etc/hosts.octopus-backup) et cache DNS vidé."));
      await reload();
    } catch (e) {
      setError(String(e));
    }
    setSaving(false);
  };

  return (
    <div className="settings-group">
      <div className="toolbar wrap">
        <div className="segmented" role="radiogroup" aria-label={tr("Affichage")}>
          <button role="radio" aria-checked={mode === "list"} className={mode === "list" ? "selected" : ""} onClick={() => switchMode("list")}>{tr("Entrées")}</button>
          <button role="radio" aria-checked={mode === "text"} className={mode === "text" ? "selected" : ""} onClick={() => switchMode("text")}>{tr("Texte")}</button>
        </div>
        <span className="muted small">{tr("Associe des noms à des adresses IP, avant le DNS. Une entrée décochée est mise en commentaire.")}</span>
        <span className="grow" />
        <button className="button" onClick={reload} disabled={saving}><RefreshCw size={14} aria-hidden="true" />{tr("Recharger")}</button>
        <button className="button" onClick={discard} disabled={!changed || saving}>{tr("Annuler les changements")}</button>
        <button className="button primary" onClick={save} disabled={!changed || invalid || saving} title={tr("Touch ID ou ton mot de passe te seront demandés.")}>
          {saving ? <span className="spinner" /> : null}{tr("Enregistrer")}
        </button>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {base === null && !error && <p className="loading">{tr("Lecture de /etc/hosts…")}</p>}

      {base !== null && mode === "list" && (
        <div className="table-wrap">
          <table className="table hosts-table">
            <thead><tr><th>{tr("Active")}</th><th>{tr("Adresse")}</th><th>{tr("Noms")}</th><th>{tr("Commentaire")}</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const system = r.id !== null && isSystem(original.find((o) => o.id === r.id) ?? r);
                return (
                  <tr key={r.key} className={r.enabled ? "" : "dimmed"}>
                    <td><input type="checkbox" checked={r.enabled} disabled={system} onChange={(e) => update(r.key, { enabled: e.target.checked })} aria-label={tr("Active")} /></td>
                    <td><input className={`input mono ${looksLikeIp(r.address) ? "" : "invalid"}`} value={r.address} disabled={system} spellCheck={false} onChange={(e) => update(r.key, { address: e.target.value })} aria-label={tr("Adresse")} /></td>
                    <td><input className={`input mono wide ${validNames(r.names) ? "" : "invalid"}`} value={r.names} disabled={system} spellCheck={false} placeholder="nas.local nas" onChange={(e) => update(r.key, { names: e.target.value })} aria-label={tr("Noms")} /></td>
                    <td><input className="input" value={r.comment} disabled={system} onChange={(e) => update(r.key, { comment: e.target.value })} aria-label={tr("Commentaire")} /></td>
                    <td>
                      {system
                        ? <span className="muted" title={tr("Entrée de macOS, à ne pas modifier")}><Lock size={14} /></span>
                        : <button className="icon-button" onClick={() => remove(r.key)} title={tr("Supprimer")} aria-label={tr("Supprimer")}><Trash2 size={14} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="table-foot"><button className="button small" onClick={add}><Plus size={14} aria-hidden="true" />{tr("Ajouter une entrée")}</button></div>
        </div>
      )}
      {base !== null && mode === "text" && (
        <textarea className="input mono code-editor" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={18} aria-label="/etc/hosts" />
      )}
    </div>
  );
}
