import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { AppWindow, FolderOpen, RefreshCw, Trash2 } from "lucide-react";
import { useTr } from "../../i18n";
import { fileIcon, useIcons } from "../../lib/icons";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";

export type LoginItem = { index: number; name: string; path: string | null; hidden: boolean; appPath: string | null };

const LOGIN_ITEMS_URL = "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";
const AUTOMATION_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation";
/** Même texte que login_items::NOT_AUTHORIZED côté Rust. */
const NOT_AUTHORIZED = "Octopus n'a pas le droit de contrôler System Events. Autorise-le dans Réglages Système > Confidentialité et sécurité > Automatisation, puis actualise.";

const isMissing = (i: LoginItem) => i.appPath === null;
/** Plusieurs éléments peuvent porter le même nom : la position les distingue. */
const keyOf = (i: LoginItem) => String(i.index);
const home = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** Apps ouvertes à l'ouverture de session (Réglages Système > Général > Ouverture). */
export function LoginItemsTab() {
  const { tr } = useTr();
  const [items, setItems] = useState<LoginItem[] | null>(null);
  const [missingOnly, setMissingOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<LoginItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = await invoke<LoginItem[]>("login_items_list");
      setItems(list);
      setSelected((s) => new Set([...s].filter((k) => list.some((i) => keyOf(i) === k))));
    } catch (e) {
      setError(tr(String(e)));
    }
    setBusy(false);
  };
  useEffect(() => { reload(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? [])
      .filter((i) => !missingOnly || isMissing(i))
      .filter((i) => !q || [i.name, i.path ?? "", i.appPath ?? ""].some((t) => t.toLowerCase().includes(q)));
  }, [items, missingOnly, search]);

  const icons = useIcons(filtered.flatMap((i) => (i.appPath ? [fileIcon(i.appPath)] : [])), 22);
  const chosen = (items ?? []).filter((i) => selected.has(keyOf(i)));
  const missing = (items ?? []).filter(isMissing).length;

  const toggle = (key: string) => setSelected((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const allVisibleSelected = filtered.length > 0 && filtered.every((i) => selected.has(keyOf(i)));
  const toggleAll = () => setSelected(allVisibleSelected ? new Set() : new Set(filtered.map(keyOf)));

  const remove = async () => {
    const targets = removing;
    setRemoving([]);
    setBusy(true);
    setMessage(null);
    try {
      await invoke("login_items_remove", { targets: targets.map(({ index, name, path }) => ({ index, name, path })) });
      setMessage(targets.length === 1
        ? tr("« {{0}} » ne s'ouvrira plus à l'ouverture de session.", targets[0].name)
        : tr("{{0}} apps ne s'ouvriront plus à l'ouverture de session.", targets.length));
      setSelected(new Set());
    } catch (e) {
      setError(tr(String(e)));
    }
    await reload();
  };

  const removeMessage = removing.every(isMissing)
    ? tr("Leur app est introuvable : ce sont très probablement des restes d'apps désinstallées.")
    : tr("Les apps restent installées : elles ne s'ouvriront simplement plus quand tu ouvres ta session.");

  return (
    <>
      <div className="ring-cards">
        <button className={`ring-card shortcut ${!missingOnly ? "active" : ""}`} onClick={() => setMissingOnly(false)}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("Apps")}</span><strong>{items ? items.length : "—"}</strong></div>
        </button>
        <button className={`ring-card shortcut ${missingOnly ? "active" : ""}`} onClick={() => setMissingOnly(!missingOnly)}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("App introuvable")}</span><strong className={missing ? "warn" : ""}>{items ? missing : "—"}</strong></div>
        </button>
      </div>

      <div className="toolbar wrap">
        <span className="muted small">{tr("Les apps listées dans Réglages Système > Général > Ouverture. C'est ce que contrôle « Login Items » dans Optimiser.")}</span>
        <span className="grow" />
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Nom ou emplacement")} aria-label={tr("Rechercher")} />
        {busy && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={() => openUrl(LOGIN_ITEMS_URL).catch(() => {})}>{tr("Réglages…")}</button>
        <button className="button" onClick={reload} disabled={busy}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>

      <div className="toolbar selection-bar">
        <span className="muted">{chosen.length === 0 ? tr("Coche une ou plusieurs apps pour les retirer de l'ouverture de session.") : tr("{{0}} sélectionnés", chosen.length)}</span>
        <span className="grow" />
        <button className="button" disabled={chosen.length !== 1 || !chosen[0]?.appPath} onClick={() => revealItemInDir(chosen[0].appPath!)}><FolderOpen size={14} aria-hidden="true" />{tr("Afficher l'app dans le Finder")}</button>
        <button className="button danger-outline" disabled={chosen.length === 0 || busy} onClick={() => setRemoving(chosen)}><Trash2 size={14} aria-hidden="true" />{tr("Retirer…")}</button>
      </div>

      {error && (error === tr(NOT_AUTHORIZED)
        ? <div className="notice">{tr(NOT_AUTHORIZED)} <button className="link-button" onClick={() => openUrl(AUTOMATION_URL).catch(() => {})}>{tr("Ouvrir Automatisation")}</button></div>
        : <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />)}
      {message && <div className="notice">{message}</div>}
      {!items && !error && <p className="loading">{tr("Lecture des apps ouvertes à l'ouverture de session…")}</p>}
      {items?.length === 0 && <div className="empty-state"><strong>{tr("Aucune app à l'ouverture de session")}</strong></div>}
      {items && items.length > 0 && filtered.length === 0 && <p className="empty-state">{tr("Aucun résultat")}</p>}

      {filtered.length > 0 && (
        <div className="table-wrap scroll">
          <table className="table launch-table">
            <colgroup><col style={{ width: 40 }} /><col style={{ width: "32%" }} /><col style={{ width: "12%" }} /><col /></colgroup>
            <thead>
              <tr>
                <th><input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} aria-label={tr("Tout sélectionner")} /></th>
                <th>{tr("App")}</th><th>{tr("Ouverture")}</th><th>{tr("Emplacement")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const icon = i.appPath ? icons.get(fileIcon(i.appPath)) : null;
                const shown = i.appPath ?? i.path;
                return (
                  <tr key={keyOf(i)} className={selected.has(keyOf(i)) ? "selected" : ""} onClick={() => toggle(keyOf(i))}>
                    <td><input type="checkbox" checked={selected.has(keyOf(i))} onChange={() => toggle(keyOf(i))} onClick={(e) => e.stopPropagation()} aria-label={i.name} /></td>
                    <td>
                      <div className="item-cell">
                        {icon ? <img src={icon} width={22} height={22} alt="" /> : <span className="item-cell-icon"><AppWindow size={16} /></span>}
                        <div className="item-cell-text">
                          <span className="name" title={i.name}>{i.name}{isMissing(i) && <span className="pill warn">{tr("App introuvable")}</span>}</span>
                        </div>
                      </div>
                    </td>
                    <td className="muted">{i.hidden ? tr("Masquée") : tr("Normale")}</td>
                    <td className={`mono small program ${isMissing(i) ? "orphan" : "muted"}`} title={shown ?? ""}>{shown ? home(shown) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={removing.length > 0}
        title={removing.length === 1 ? tr("Retirer « {{0}} » de l'ouverture de session ?", removing[0].name) : tr("Retirer {{0}} apps de l'ouverture de session ?", removing.length)}
        message={removeMessage}
        confirmLabel={tr("Retirer")}
        onConfirm={remove}
        onCancel={() => setRemoving([])}
      />
    </>
  );
}
