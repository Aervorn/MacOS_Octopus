import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Trash2 } from "lucide-react";
import { useTr } from "../../i18n";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import type { KnownHost } from "./api";

const shortType = (t: string) => t.replace(/^ssh-/, "").replace(/^ecdsa-sha2-/, "ecdsa ").toUpperCase();

/** Hôtes connus de ~/.ssh/known_hosts (portage de KnownHostsView.swift). */
export function KnownHostsTab({ revision }: { revision: number }) {
  const { tr } = useTr();
  const [data, setData] = useState<{ text: string; entries: KnownHost[] } | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [host, setHost] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => invoke<{ text: string; entries: KnownHost[] }>("ssh_known_hosts").then((d) => { setData(d); setSelected(new Set()); }).catch((e) => setError(String(e)));
  useEffect(() => { reload(); }, [revision]);

  const name = (e: KnownHost) => (e.hosts ? e.hosts.join(", ") : tr("Hôte haché"));
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.entries ?? []).filter((e) => !q || (e.hosts ?? []).some((h) => h.toLowerCase().includes(q)));
  }, [data, search]);
  const hashed = (data?.entries ?? []).filter((e) => !e.hosts).length;

  const removeLines = async () => {
    setConfirm(false);
    try {
      await invoke("ssh_known_remove_lines", { base: data!.text, lines: [...selected] });
      setMessage(selected.size === 1 ? tr("1 entrée supprimée.") : tr("{{0}} entrées supprimées.", selected.size));
    } catch (e) {
      setError(String(e));
    }
    reload();
  };
  const removeHost = async () => {
    const h = host.trim();
    try {
      const removed = await invoke<boolean>("ssh_known_remove_host", { host: h });
      setMessage(removed ? tr("Clés de « {{0}} » supprimées (copie dans known_hosts.old).", h) : tr("Aucune entrée pour « {{0}} ».", h));
      if (removed) setHost("");
    } catch (e) {
      setError(String(e));
    }
    reload();
  };
  const toggle = (line: number) => setSelected((s) => { const n = new Set(s); if (n.has(line)) n.delete(line); else n.add(line); return n; });

  return (
    <div className="settings-group">
      <div className="toolbar wrap">
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Rechercher un hôte")} aria-label={tr("Rechercher")} />
        <span className="grow" />
        <button className="button danger-outline" disabled={selected.size === 0} onClick={() => setConfirm(true)}><Trash2 size={14} aria-hidden="true" />{tr("Supprimer la sélection")}</button>
        <button className="button" onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      <form className="field" onSubmit={(e) => { e.preventDefault(); removeHost(); }}>
        <span>{tr("Supprimer toutes les clés d'un hôte :")}</span>
        <input className="input mono" value={host} placeholder={tr("serveur.lan ou 192.168.1.10")} spellCheck={false} onChange={(e) => setHost(e.target.value)} aria-label={tr("Hôte")} />
        <button type="submit" className="button" disabled={!host.trim()}>{tr("Supprimer")}</button>
      </form>
      {hashed > 0 && <p className="muted small">{hashed === 1 ? tr("1 entrée hachée : son nom n'est pas lisible, mais ce champ la retrouve aussi.") : tr("{{0}} entrées hachées : leur nom n'est pas lisible, mais ce champ les retrouve aussi.", hashed)}</p>}
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {data?.entries.length === 0 && <div className="empty-state"><strong>{tr("Aucun hôte connu")}</strong><p>{tr("~/.ssh/known_hosts est vide ou absent.")}</p></div>}
      {filtered.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th /><th>{tr("Hôte")}</th><th>{tr("Type de clé")}</th><th className="num">#</th></tr></thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.line} className={selected.has(e.line) ? "selected" : ""} onClick={() => toggle(e.line)}>
                  <td><input type="checkbox" checked={selected.has(e.line)} onChange={() => toggle(e.line)} onClick={(ev) => ev.stopPropagation()} aria-label={name(e)} /></td>
                  <td className={e.hosts ? "mono small" : "muted"}>{name(e)}{e.marker && <span className="pill">{e.marker}</span>}</td>
                  <td className="small">{shortType(e.keyType)}</td>
                  <td className="num muted small">{e.line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog open={confirm} title={selected.size === 1 ? tr("Supprimer cette entrée ?") : tr("Supprimer {{0}} entrées ?", selected.size)}
        message={tr("À la prochaine connexion, ssh te demandera de confirmer la clé du serveur. Une copie du fichier est gardée dans known_hosts.old.")}
        confirmLabel={tr("Supprimer")} onConfirm={removeLines} onCancel={() => setConfirm(false)} />
    </div>
  );
}
