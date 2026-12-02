import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { CircleCheck, CirclePause, CirclePlay, FileText, RefreshCw, Settings, Cog, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { fileIcon, useIcons } from "../../lib/icons";
import { useSettings } from "../../lib/settings";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { Sheet } from "../../ui/Sheet";
import { LoginItemsTab } from "./LoginItemsTab";

type Scope = "user" | "allUsers" | "system";
type State =
  | { kind: "running"; pid: number }
  | { kind: "loaded"; lastExit: number | null }
  | { kind: "notLoaded" } | { kind: "disabled" } | { kind: "unknown" };
type Signer =
  | { kind: "apple" } | { kind: "developer"; name: string; team: string | null }
  | { kind: "adHoc" } | { kind: "unsigned" } | { kind: "unknown" };
export type LaunchItem = {
  path: string; label: string; scope: Scope; program: string | null; arguments: string[];
  programExists: boolean | null; runAtLoad: boolean; keepAlive: boolean; startInterval: number | null;
  hasCalendarInterval: boolean; watchesPaths: boolean; associatedBundleIds: string[];
  owningApp: string | null; modified: number | null; state: State; signer: Signer;
};

const SCOPE_TITLE: Record<Scope, string> = { user: "Mon compte", allUsers: "Tous les utilisateurs", system: "Système (root)" };
const SCOPE_RANK: Record<Scope, number> = { user: 0, allUsers: 1, system: 2 };

export const isOrphan = (i: LaunchItem) => i.programExists === false;
export const isSuspicious = (s: Signer) => s.kind === "unsigned" || s.kind === "adHoc";
/** Programme introuvable, non signé ou signé localement. */
export const isProblem = (i: LaunchItem) => isOrphan(i) || isSuspicious(i.signer);
type Reviewed = Record<string, number | null>;
/** Marqué OK, et le plist n'a pas changé depuis. */
export const isReviewed = (i: LaunchItem, reviewed: Reviewed = useSettings.getState().startupReviewed) =>
  i.path in reviewed && reviewed[i.path] === i.modified;
/** Éléments « à vérifier » : problèmes que l'utilisateur n'a pas marqués OK. */
export const needsReview = (i: LaunchItem, reviewed?: Reviewed) => isProblem(i) && !isReviewed(i, reviewed);
export const countProblems = (items: LaunchItem[], reviewed?: Reviewed) => items.filter((i) => needsReview(i, reviewed)).length;
const isDisabled = (i: LaunchItem) => i.state.kind === "disabled";
const fileName = (path: string) => path.split("/").pop() ?? path;
const appName = (app: string) => fileName(app).replace(/\.app$/, "");

function stateColor(s: State): string {
  switch (s.kind) {
    case "running": return "var(--level-ok)";
    case "loaded": return s.lastExit ? "var(--level-warn)" : "var(--cat-blue-ink)";
    case "disabled": return "var(--text-muted)";
    default: return "var(--track)";
  }
}

/**
 * Éléments de démarrage : services en arrière-plan (LaunchAgents/Daemons) et apps ouvertes
 * à l'ouverture de session (System Events, chargées seulement à l'ouverture de l'onglet).
 */
export function LaunchItemsView() {
  const { tr } = useTr();
  const [tab, setTab] = useState<"background" | "login">("background");
  const tabs = [["background", "Services en arrière-plan"], ["login", "Ouverture de session"]] as const;
  return (
    <div className="page fill">
      <div className="segmented" role="tablist" aria-label={tr("Éléments de démarrage")}>
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>{tr(label)}</button>
        ))}
      </div>
      {tab === "background" ? <BackgroundItemsTab /> : <LoginItemsTab />}
    </div>
  );
}

/** LaunchAgents et LaunchDaemons (portage de LaunchItemsView.swift). */
function BackgroundItemsTab() {
  const { tr } = useTr();
  const [items, setItems] = useState<LaunchItem[] | null>(null);
  const [scope, setScope] = useState<Scope | "all">("all");
  const [problemsOnly, setProblemsOnly] = useState(false);
  /** Raccourci des cartes du haut : en cours, désactivés ou tous. */
  const [stateFilter, setStateFilter] = useState<"all" | "running" | "disabled">("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [trashing, setTrashing] = useState<LaunchItem[]>([]);
  const [plist, setPlist] = useState<{ item: LaunchItem; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reviewed = useSettings((s) => s.startupReviewed);
  const setReviewed = useSettings((s) => s.setStartupReviewed);

  const reload = async () => {
    setBusy(true);
    try {
      const list = await invoke<LaunchItem[]>("launch_items_list");
      setItems(list);
      // La sélection ne garde que ce qui existe encore
      setSelected((s) => new Set([...s].filter((p) => list.some((i) => i.path === p))));
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  useEffect(() => { reload(); }, []);
  // Repris par la page de la section et la pastille de la barre latérale
  useEffect(() => { if (items) useApp.setState({ startupProblems: countProblems(items, reviewed) }); }, [items, reviewed]);

  const schedule = (i: LaunchItem): string => {
    if (i.keepAlive) return tr("Permanent");
    const n = i.startInterval;
    if (n && n > 0) return n >= 3600 && n % 3600 === 0 ? tr("Toutes les {{0}} h", n / 3600) : n >= 60 ? tr("Toutes les {{0}} min", Math.round(n / 60)) : tr("Toutes les {{0}} s", n);
    if (i.hasCalendarInterval) return tr("Planifié");
    if (i.watchesPaths) return tr("Sur modification");
    if (i.runAtLoad) return i.scope === "system" ? tr("Au démarrage") : tr("À l'ouverture de session");
    return tr("À la demande");
  };
  const stateTitle = (s: State): string => {
    switch (s.kind) {
      case "running": return tr("En cours (PID {{0}})", s.pid);
      case "loaded": return s.lastExit ? tr("Arrêté (code {{0}})", s.lastExit) : tr("Prêt");
      case "notLoaded": return tr("Non chargé");
      case "disabled": return tr("Désactivé");
      default: return tr("Inconnu");
    }
  };
  const signerTitle = (s: Signer): string => {
    switch (s.kind) {
      case "apple": return "Apple";
      case "developer": return s.name;
      case "adHoc": return tr("Signature locale");
      case "unsigned": return tr("Non signé");
      default: return "—";
    }
  };
  const signerHelp = (s: Signer): string => {
    switch (s.kind) {
      case "developer": return s.team ? tr("{{0}} — équipe {{1}}", s.name, s.team) : s.name;
      case "unsigned": return tr("Le programme n'est pas signé : son origine ne peut pas être vérifiée.");
      case "adHoc": return tr("Signature locale, sans identité de développeur vérifiée.");
      default: return signerTitle(s);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? [])
      .filter((i) => scope === "all" || i.scope === scope)
      .filter((i) => !problemsOnly || isProblem(i))
      .filter((i) => stateFilter === "all" || (stateFilter === "running" ? i.state.kind === "running" : isDisabled(i)))
      .filter((i) => !q || [i.label, i.program ?? "", i.owningApp ?? "", signerTitle(i.signer)].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || a.label.localeCompare(b.label));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, scope, problemsOnly, search, stateFilter, reviewed]);

  const icons = useIcons(filtered.flatMap((i) => (i.owningApp ? [fileIcon(i.owningApp)] : [])), 22);
  const chosen = (items ?? []).filter((i) => selected.has(i.path));
  const orphans = (items ?? []).filter(isOrphan).length;
  const running = (items ?? []).filter((i) => i.state.kind === "running").length;
  const disabledCount = (items ?? []).filter(isDisabled).length;
  const problems = countProblems(items ?? [], reviewed);
  const reviewedCount = (items ?? []).filter((i) => isProblem(i) && isReviewed(i, reviewed)).length;

  const toggle = (path: string) => setSelected((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const allVisibleSelected = filtered.length > 0 && filtered.every((i) => selected.has(i.path));
  const toggleAll = () => setSelected(allVisibleSelected ? new Set() : new Set(filtered.map((i) => i.path)));

  const setEnabled = async (targets: LaunchItem[], enable: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await invoke("launch_items_set_enabled", { paths: targets.map((i) => i.path), enable });
      const one = targets.length === 1;
      setMessage(enable
        ? (one ? tr("« {{0}} » est réactivé.", targets[0].label) : tr("{{0}} éléments ont été réactivés.", targets.length))
        : (one ? tr("« {{0}} » est désactivé.", targets[0].label) : tr("{{0}} éléments ont été désactivés.", targets.length)));
    } catch (e) {
      setError(String(e));
    }
    await reload();
  };

  const trash = async () => {
    const targets = trashing;
    setTrashing([]);
    setBusy(true);
    setMessage(null);
    try {
      const failures = await invoke<string[]>("launch_items_trash", { paths: targets.map((i) => i.path) });
      if (failures.length) setError(tr("Échec pour : {{0}}", failures.map(fileName).join(", ")));
      else setMessage(targets.length === 1 ? tr("« {{0}} » est dans la Corbeille.", fileName(targets[0].path)) : tr("{{0}} éléments sont dans la Corbeille.", targets.length));
      setSelected(new Set());
    } catch (e) {
      setError(String(e));
    }
    await reload();
  };

  const showPlist = async (item: LaunchItem) => {
    try {
      setPlist({ item, text: await invoke<string>("launch_items_plist", { path: item.path }) });
    } catch (e) {
      setError(String(e));
    }
  };

  const trashMessage = trashing.every(isOrphan)
    ? tr("Leur programme n'existe plus : ce sont très probablement des restes d'apps désinstallées.")
    : tr("Les éléments sont arrêtés et leurs fichiers partent à la Corbeille. Une app qui en dépend pourrait ne plus fonctionner correctement, ou les réinstaller.")
      + (trashing.some((i) => i.scope !== "user") ? tr(" Touch ID ou ton mot de passe te seront demandés une fois.") : "");

  const toReview = chosen.filter((i) => needsReview(i, reviewed));
  const toUnreview = chosen.filter((i) => isProblem(i) && isReviewed(i, reviewed));
  const markReviewed = (targets: LaunchItem[], ok: boolean) => {
    setReviewed(targets.map((i) => ({ path: i.path, modified: i.modified })), ok);
    const one = targets.length === 1;
    setMessage(ok
      ? (one ? tr("« {{0}} » est marqué OK : il ne compte plus dans « À vérifier ».", targets[0].label) : tr("{{0}} éléments sont marqués OK : ils ne comptent plus dans « À vérifier ».", targets.length))
      : (one ? tr("« {{0}} » est de nouveau à vérifier.", targets[0].label) : tr("{{0}} éléments sont de nouveau à vérifier.", targets.length)));
    setSelected(new Set());
  };

  const canEnable = chosen.some(isDisabled);
  const canDisable = chosen.some((i) => !isDisabled(i));

  return (
    <>
      <div className="ring-cards">
        <button className={`ring-card shortcut ${stateFilter === "all" && !problemsOnly ? "active" : ""}`} onClick={() => { setStateFilter("all"); setProblemsOnly(false); }}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("Éléments")}</span><strong>{items ? items.length : "—"}</strong></div>
        </button>
        <button className={`ring-card shortcut ${stateFilter === "running" ? "active" : ""}`} onClick={() => { setStateFilter(stateFilter === "running" ? "all" : "running"); setProblemsOnly(false); }}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("En cours")}</span><strong>{items ? running : "—"}</strong></div>
        </button>
        <button className={`ring-card shortcut ${stateFilter === "disabled" ? "active" : ""}`} onClick={() => { setStateFilter(stateFilter === "disabled" ? "all" : "disabled"); setProblemsOnly(false); }}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("Désactivés")}</span><strong className="muted">{items ? disabledCount : "—"}</strong></div>
        </button>
        <button className={`ring-card shortcut ${problemsOnly ? "active" : ""}`} onClick={() => { setProblemsOnly(!problemsOnly); setStateFilter("all"); }}>
          <div className="ring-card-text"><span className="ring-card-label">{tr("À vérifier")}</span><strong className={problems ? "warn" : ""}>{items ? problems : "—"}</strong>
            {orphans > 0 && <span className="muted small">{orphans === 1 ? tr("1 élément dont le programme n'existe plus") : tr("{{0}} éléments dont le programme n'existe plus", orphans)}</span>}
            {reviewedCount > 0 && <span className="muted small">{reviewedCount === 1 ? tr("1 élément marqué OK") : tr("{{0}} éléments marqués OK", reviewedCount)}</span>}
          </div>
        </button>
      </div>

      <div className="toolbar wrap">
        <div className="segmented" role="radiogroup" aria-label={tr("Portée")}>
          {(["all", "user", "allUsers", "system"] as const).map((s) => (
            <button key={s} role="radio" aria-checked={scope === s} className={scope === s ? "selected" : ""} onClick={() => setScope(s)}>
              {s === "all" ? tr("Tout") : tr(SCOPE_TITLE[s])}
            </button>
          ))}
        </div>
        <label className="toggle" title={tr("Programmes introuvables (restes d'apps) et programmes non signés")}>
          <input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} />
          <span>{tr("Problèmes seulement")}</span>
        </label>
        <span className="grow" />
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Nom, éditeur, programme")} aria-label={tr("Rechercher")} />
        {busy && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={reload} disabled={busy}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>

      <div className="toolbar selection-bar">
        <span className="muted">{chosen.length === 0 ? tr("Coche un ou plusieurs éléments pour les désactiver ou les supprimer.") : tr("{{0}} sélectionnés", chosen.length)}</span>
        <span className="grow" />
        <button className="button" disabled={!canDisable || busy} onClick={() => setEnabled(chosen.filter((i) => !isDisabled(i)), false)}><CirclePause size={14} aria-hidden="true" />{tr("Désactiver")}</button>
        <button className="button" disabled={!canEnable || busy} onClick={() => setEnabled(chosen.filter(isDisabled), true)}><CirclePlay size={14} aria-hidden="true" />{tr("Activer")}</button>
        {toUnreview.length > 0 && toReview.length === 0
          ? <button className="button" onClick={() => markReviewed(toUnreview, false)} title={tr("L'élément compte de nouveau dans « À vérifier »")}><Undo2 size={14} aria-hidden="true" />{tr("Remettre à vérifier")}</button>
          : <button className="button" disabled={toReview.length === 0} onClick={() => markReviewed(toReview, true)} title={tr("Tu l'as vérifié et tu le gardes : il ne compte plus dans « À vérifier ». S'il change, il y revient.")}><CircleCheck size={14} aria-hidden="true" />{tr("Marquer OK")}</button>}
        <button className="button" disabled={chosen.length !== 1} onClick={() => showPlist(chosen[0])}><FileText size={14} aria-hidden="true" />{tr("Voir le plist")}</button>
        <button className="button danger-outline" disabled={chosen.length === 0 || busy} onClick={() => setTrashing(chosen)}><Trash2 size={14} aria-hidden="true" />{chosen.length > 1 ? tr("Mettre les {{0}} à la Corbeille…", chosen.length) : tr("Mettre à la Corbeille…")}</button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!items && !error && <p className="loading">{tr("Lecture des éléments de démarrage…")}</p>}
      {items?.length === 0 && <div className="empty-state"><strong>{tr("Aucun élément de démarrage")}</strong><p>{tr("Aucune app n'a installé de LaunchAgent ou de LaunchDaemon.")}</p></div>}
      {items && items.length > 0 && filtered.length === 0 && <p className="empty-state">{tr("Aucun résultat")}</p>}

      {filtered.length > 0 && (
        <div className="table-wrap scroll">
          <table className="table launch-table">
            <colgroup>
              <col style={{ width: 40 }} /><col style={{ width: "27%" }} /><col style={{ width: "12%" }} /><col style={{ width: "13%" }} />
              <col style={{ width: "14%" }} /><col style={{ width: "17%" }} /><col />
            </colgroup>
            <thead>
              <tr>
                <th><input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} aria-label={tr("Tout sélectionner")} /></th>
                <th>{tr("Élément")}</th><th>{tr("Portée")}</th><th>{tr("Lancement")}</th><th>{tr("État")}</th><th>{tr("Éditeur")}</th><th>{tr("Programme")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const icon = i.owningApp ? icons.get(fileIcon(i.owningApp)) : null;
                const ok = isProblem(i) && isReviewed(i, reviewed);
                return (
                  <tr key={i.path} className={`${selected.has(i.path) ? "selected" : ""} ${isDisabled(i) ? "dimmed" : ""}`} onClick={() => toggle(i.path)} onDoubleClick={() => showPlist(i)}>
                    <td><input type="checkbox" checked={selected.has(i.path)} onChange={() => toggle(i.path)} onClick={(e) => e.stopPropagation()} aria-label={i.label} /></td>
                    <td>
                      <div className="item-cell">
                        {icon ? <img src={icon} width={22} height={22} alt="" /> : <span className="item-cell-icon">{i.scope === "system" ? <Cog size={16} /> : <Settings size={16} />}</span>}
                        <div className="item-cell-text">
                          <span className="name" title={i.label}>{i.label}{isOrphan(i) && <span className={ok ? "pill" : "pill warn"}>{tr("Programme introuvable")}</span>}
                            {ok && <span className="pill ok" title={tr("Marqué OK : ne compte plus dans « À vérifier ». S'il change, il y revient.")}>OK</span>}</span>
                          <span className="muted small">{i.owningApp ? appName(i.owningApp) : fileName(i.path)}</span>
                        </div>
                      </div>
                    </td>
                    <td className="muted">{tr(SCOPE_TITLE[i.scope])}</td>
                    <td>{schedule(i)}</td>
                    <td><span className="state"><span className="dot" style={{ background: stateColor(i.state) }} />{stateTitle(i.state)}</span></td>
                    <td title={signerHelp(i.signer)} className={isSuspicious(i.signer) && !ok ? "warn" : ""}>
                      {isSuspicious(i.signer) && !ok && <TriangleAlert size={13} aria-hidden="true" />} {signerTitle(i.signer)}
                    </td>
                    <td className={`mono small program ${isOrphan(i) ? "orphan" : "muted"}`} title={[i.program, ...i.arguments].filter(Boolean).join(" ")}>
                      {i.program ? i.program.replace(/^\/Users\/[^/]+/, "~") : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={trashing.length > 0}
        title={trashing.length === 1 ? tr("Mettre « {{0}} » à la Corbeille ?", fileName(trashing[0].path)) : tr("Mettre {{0}} éléments à la Corbeille ?", trashing.length)}
        message={trashMessage}
        confirmLabel={tr("Mettre à la Corbeille")}
        onConfirm={trash}
        onCancel={() => setTrashing([])}
      />
      <Sheet
        open={plist !== null}
        title={plist ? fileName(plist.item.path) : ""}
        onClose={() => setPlist(null)}
        actions={plist && (
          <>
            <button className="button" onClick={() => revealItemInDir(plist.item.path)}>{tr("Afficher le plist dans le Finder")}</button>
            {plist.item.owningApp && <button className="button" onClick={() => revealItemInDir(plist.item.owningApp!)}>{tr("Afficher l'app dans le Finder")}</button>}
          </>
        )}
      >
        <pre className="code-view selectable">{plist?.text}</pre>
      </Sheet>
    </>
  );
}
