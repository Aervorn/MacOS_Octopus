import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { File, Globe, Mail, RefreshCw, X } from "lucide-react";
import { useTr } from "../../i18n";
import { fileIcon, typeIcon, useIcons } from "../../lib/icons";
import { useSettings } from "../../lib/settings";
import { ErrorBanner } from "../../ui/Card";

type AppRef = { path: string; name: string };
type Entry = {
  id: string; title: string; titleIsKey: boolean; extensions: string[]; family: string; custom: boolean;
  defaultApp: AppRef | null; candidates: AppRef[];
};

const FAMILY_ORDER = ["Liens", "Documents", "Images", "Audio", "Vidéo", "Code et configuration", "Archives et images disque", "Ajoutés"];
const OTHER = "\u0000other";

/** Apps capables d'ouvrir au moins un des types choisis, les plus polyvalentes d'abord. */
function unionCandidates(entries: Entry[]): AppRef[] {
  const counts = new Map<string, { app: AppRef; n: number }>();
  for (const e of entries) for (const a of e.candidates) {
    const c = counts.get(a.path);
    counts.set(a.path, { app: a, n: (c?.n ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.app.name.localeCompare(b.app.name)).map((c) => c.app);
}

/** Menu des apps proposées, avec « Autre app… » pour en choisir une absente de la liste. */
function AppPicker({ value, candidates, placeholder, onChoose, disabled }: {
  value: AppRef | null; candidates: AppRef[]; placeholder: string; onChoose: (app: string) => void; disabled?: boolean;
}) {
  const { tr } = useTr();
  const list = value && !candidates.some((c) => c.path === value.path) ? [value, ...candidates] : candidates;
  const choose = async (path: string) => {
    if (path !== OTHER) return onChoose(path);
    const chosen = await open({ multiple: false, directory: false, defaultPath: "/Applications", filters: [{ name: "Apps", extensions: ["app"] }] });
    if (typeof chosen === "string") onChoose(chosen);
  };
  return (
    <select className="input app-picker" value={value?.path ?? ""} disabled={disabled} onChange={(e) => choose(e.target.value)} aria-label={tr("App par défaut")}>
      {!value && <option value="">{placeholder}</option>}
      {list.map((a) => <option key={a.path} value={a.path} title={a.path}>{a.name}</option>)}
      <option value={OTHER}>{tr("Autre app…")}</option>
    </select>
  );
}

/** Apps par défaut (portage de DefaultAppsView.swift). */
export function DefaultAppsView() {
  const { tr } = useTr();
  const custom = useSettings((s) => s.customExtensions);
  const setCustom = useSettings((s) => s.setCustomExtensions);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newExtension, setNewExtension] = useState("");
  const [extensionError, setExtensionError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async (extensions = custom): Promise<Entry[] | null> => {
    try {
      const list = await invoke<Entry[]>("default_apps_list", { custom: extensions });
      setEntries(list);
      return list;
    } catch (e) {
      setError(String(e));
      return null;
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, []);

  const title = (e: Entry) => (e.titleIsKey ? tr(e.title) : e.title);
  const filtered = useMemo(() => {
    const q = search.trim().replace(/^\.+/, "").toLowerCase();
    if (!entries || !q) return entries ?? [];
    return entries.filter((e) => title(e).toLowerCase().includes(q) || e.extensions.some((x) => x.includes(q)) || e.defaultApp?.name.toLowerCase().includes(q));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, search]);

  const icons = useIcons([
    ...filtered.filter((e) => !e.id.startsWith("scheme:")).map((e) => typeIcon(e.id)),
    ...filtered.flatMap((e) => (e.defaultApp ? [fileIcon(e.defaultApp.path)] : [])),
  ], 24);

  const chosen = (entries ?? []).filter((e) => selected.has(e.id));

  const setDefault = async (app: string, targets: Entry[]) => {
    setBusy(true);
    setMessage(null);
    if (targets.some((t) => t.id.startsWith("scheme:"))) setMessage(tr("macOS te demande de confirmer le changement…"));
    try {
      const refused = await invoke<{ id: string; reason: string }[]>("default_apps_set", { app, targets: targets.map((t) => t.id) });
      const name = app.split("/").pop()!.replace(/\.app$/, "");
      if (refused.length) {
        // Le message de macOS aide à comprendre pourquoi (confirmation refusée, app non enregistrée…)
        const details = refused.map((r) => `${title(targets.find((t) => t.id === r.id)!)} : ${r.reason}`).join(" · ");
        setMessage(tr("Refusé pour : {{0}}.", details));
        await reload();
      } else {
        // macOS peut répondre « réussi » alors que la confirmation a été refusée : on relit pour vérifier
        const list = await reload();
        const unchanged = targets.filter((t) => list?.find((e) => e.id === t.id)?.defaultApp?.path !== app);
        if (unchanged.length) {
          setMessage(tr("macOS n'a pas appliqué le changement pour : {{0}}. Si une confirmation s'est affichée, choisis {{1}} dans celle-ci.", unchanged.map(title).join(", "), name));
        } else {
          setMessage(targets.length === 1 ? tr("« {{0}} » s'ouvre maintenant avec {{1}}.", title(targets[0]), name) : tr("{{0}} types s'ouvrent maintenant avec {{1}}.", targets.length, name));
          setSelected(new Set());
        }
      }
    } catch (e) {
      setError(String(e));
      await reload();
    }
    setBusy(false);
  };

  const addExtension = async () => {
    const ext = await invoke<string | null>("default_apps_check_extension", { text: newExtension });
    if (!ext) { setExtensionError(true); return; }
    const existing = entries?.find((e) => e.extensions.includes(ext));
    setNewExtension("");
    if (existing) { setMessage(tr(".{{0}} est déjà dans la liste ({{1}}).", ext, title(existing))); return; }
    const next = [...custom, ext];
    setCustom(next);
    await reload(next);
  };
  const removeCustom = async (entry: Entry) => {
    const next = custom.filter((x) => !entry.extensions.includes(x));
    setCustom(next);
    await reload(next);
  };

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const extensionsText = (e: Entry) => (e.id.startsWith("scheme:") ? e.extensions.join(", ") : e.extensions.map((x) => "." + x).join(" "));

  return (
    <div className="page">
      <div className="toolbar wrap">
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Type, extension ou app")} aria-label={tr("Rechercher")} />
        <span className="grow" />
        <form className="field" onSubmit={(e) => { e.preventDefault(); addExtension(); }}>
          <span className="muted">{tr("Autre extension :")}</span>
          <input className={`input mono narrow ${extensionError ? "invalid" : ""}`} value={newExtension} placeholder=".toml" spellCheck={false}
                 onChange={(e) => { setNewExtension(e.target.value); setExtensionError(false); }} aria-label={tr("Autre extension :")} />
          <button type="submit" className="button" disabled={!newExtension.trim()}>{tr("Ajouter")}</button>
          {extensionError && <span className="danger-text small">{tr("Extension inconnue")}</span>}
        </form>
        {busy && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={() => reload()}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>

      <div className="toolbar selection-bar">
        {chosen.length > 1 ? (
          <>
            <span>{tr("{{0}} types sélectionnés", chosen.length)}</span>
            <AppPicker value={null} candidates={unionCandidates(chosen)} placeholder={tr("Tout ouvrir avec…")} disabled={busy} onChoose={(app) => setDefault(app, chosen)} />
            <button className="link-button" onClick={() => setSelected(new Set())}>{tr("Désélectionner")}</button>
          </>
        ) : (
          <span className="muted small">{tr("Coche plusieurs types pour les changer d'un coup (par exemple tout le code vers ton éditeur).")}</span>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!entries && !error && <p className="loading">{tr("Lecture des apps par défaut…")}</p>}
      {entries && filtered.length === 0 && <p className="empty-state">{tr("Aucun résultat")}</p>}

      {FAMILY_ORDER.map((family) => {
        const rows = filtered.filter((e) => e.family === family);
        if (rows.length === 0) return null;
        const allSelected = rows.every((r) => selected.has(r.id));
        return (
          <section key={family} className="settings-group">
            <div className="group-head">
              <h2 className="settings-title">{tr(family)}</h2>
              <button className="link-button small" onClick={() => setSelected((s) => { const n = new Set(s); rows.forEach((r) => (allSelected ? n.delete(r.id) : n.add(r.id))); return n; })}>
                {allSelected ? tr("Désélectionner") : tr("Tout sélectionner")}
              </button>
            </div>
            <div className="open-with-list">
              {rows.map((e) => {
                const typeImg = icons.get(typeIcon(e.id));
                const appImg = e.defaultApp ? icons.get(fileIcon(e.defaultApp.path)) : null;
                return (
                  <div key={e.id} className={`open-with-row ${selected.has(e.id) ? "selected" : ""}`}>
                    <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} aria-label={title(e)} />
                    <span className="type-icon">
                      {e.id === "scheme:http" ? <Globe size={20} /> : e.id === "scheme:mailto" ? <Mail size={20} /> : typeImg ? <img src={typeImg} width={24} height={24} alt="" /> : <File size={20} />}
                    </span>
                    <div className="open-with-text">
                      <span className="name">{title(e)}</span>
                      <span className="mono small muted">{extensionsText(e)}</span>
                    </div>
                    {e.custom && <button className="icon-button" title={tr("Retirer de la liste")} aria-label={tr("Retirer de la liste")} onClick={() => removeCustom(e)}><X size={14} /></button>}
                    <span className="app-icon">{appImg && <img src={appImg} width={20} height={20} alt="" />}</span>
                    <AppPicker value={e.defaultApp} candidates={e.candidates} placeholder={tr("Aucune app")} disabled={busy} onChoose={(app) => setDefault(app, [e])} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
