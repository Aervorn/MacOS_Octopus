import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowUpCircle, Ban, CircleCheck, Info, Undo2, Package as PackageIcon, Pin, RefreshCw, Trash2, TriangleAlert, Wrench } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { useSession } from "../../terminal/session";
import { useSettings } from "../../lib/settings";
import { useMonitor } from "../../lib/monitor";
import { fileIcon, useIcons } from "../../lib/icons";
import * as fmt from "../../lib/format";
import { useMultiSelect, withShift } from "../../lib/useMultiSelect";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { Modal } from "../../ui/Modal";
import { SelectAllBox } from "../../ui/SelectAllBox";
import { PackageInfo } from "./PackageInfo";
import { brewLaunch, type BrewRequest, type Coherence, type Drift, type Maintenance, type Outdated, type Package, type Status } from "./api";

type Tab = "updates" | "installed" | "coherence" | "services" | "maintenance";

/** Homebrew (portage de HomebrewView.swift). */
export function HomebrewView() {
  const { tr } = useTr();
  const selection = useApp((s) => s.selection);
  const { running, start } = useSession();
  const [status, setStatus] = useState<Status | null>(null);
  const [tab, setTab] = useState<Tab>("updates");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [info, setInfo] = useState<Package | null>(null);
  /** Augmenté par « Actualiser » : l'onglet Cohérence relance aussi son analyse des apps */
  const [refreshKey, setRefreshKey] = useState(0);
  const excluded = useSettings((s) => s.brewExcluded);

  /** Numéro de la dernière lecture : une plus ancienne qui finit après ne l'écrase pas */
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const next = await invoke<Status>("brew_status");
      if (id === latest.current) setStatus(next);
    } catch (e) {
      if (id === latest.current) setError(String(e));
    }
    if (id === latest.current) setLoading(false);
  }, []);
  // À l'ouverture, puis après chaque vérification en arrière-plan (celle qui alimente le nombre
  // de la barre des menus) : la page restée ouverte ne garde pas une liste périmée
  const monitorRun = useMonitor((s) => s.info?.lastRun.homebrew);
  useEffect(() => { reload(); }, [reload, monitorRun]);

  const terminal = (title: string, request: BrewRequest) => start(title, selection, brewLaunch(request), () => { reload(); });

  if (status && !status.brewPath) {
    return (
      <div className="page">
        <div className="empty-state big">
          <PackageIcon size={40} />
          <strong>{tr("Homebrew n'est pas installé")}</strong>
          <p>{tr("Homebrew installe les outils en ligne de commande et de nombreuses apps. L'installation officielle se fait dans le terminal et demande ton mot de passe.")}</p>
          <button className="button primary" disabled={running} onClick={() => terminal(tr("Installation de Homebrew"), { action: "install" })}>{tr("Installer Homebrew")}</button>
        </div>
      </div>
    );
  }

  const coherenceIssues = status ? status.drifts.filter((d) => !d.autoUpdates).length : 0;
  const visibleUpdates = status ? status.outdated.filter((o) => !excluded.includes(o.id)).length : null;
  const tabs: [Tab, string, number | null][] = [
    ["updates", "Mises à jour", visibleUpdates || null],
    ["installed", "Installés", status ? status.packages.length : null],
    ["coherence", "Cohérence", coherenceIssues || null],
    ["services", "Services", status ? status.services.length || null : null],
    ["maintenance", "Entretien", null],
  ];

  return (
    <div className="page fill">
      <div className="toolbar wrap">
        <div className="segmented" role="tablist" aria-label="Homebrew">
          {tabs.map(([id, label, count]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>
              {tr(label)}{count ? <span className="tab-count">{count}</span> : null}
            </button>
          ))}
        </div>
        <span className="grow" />
        {loading && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={() => { reload(); setRefreshKey((k) => k + 1); }} disabled={loading}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!status && !error && <p className="loading">{tr("Lecture de Homebrew…")}</p>}
      {status && tab === "updates" && <UpdatesTab status={status} terminal={terminal} reload={reload} setError={setError} running={running} showInfo={setInfo} />}
      {status && tab === "installed" && <InstalledTab status={status} terminal={terminal} running={running} showInfo={setInfo} />}
      {status && tab === "coherence" && <CoherenceTab status={status} terminal={terminal} reload={reload} setError={setError} setMessage={setMessage} running={running} refreshKey={refreshKey} />}
      {status && tab === "services" && <ServicesTab status={status} reload={reload} setError={setError} />}
      {status && tab === "maintenance" && <MaintenanceTab status={status} terminal={terminal} running={running} />}
      <PackageInfo pkg={info} onClose={() => setInfo(null)}
        onTerminal={(p) => { setInfo(null); terminal(`brew info ${p.name}`, { action: "info", id: p.id }); }} />
    </div>
  );
}

type Terminal = (title: string, request: BrewRequest) => void;

/** Icône de l'app d'un cask, ou icône générique. */
function PackageThumb({ icon }: { icon: string | null | undefined }) {
  return icon ? <img src={icon} width={22} height={22} alt="" /> : <span className="item-cell-icon"><PackageIcon size={16} /></span>;
}

/** Bouton « i » d'une ligne : ouvre la fiche du paquet. */
function InfoButton({ onClick }: { onClick: () => void }) {
  const { tr } = useTr();
  return (
    <button className="icon-button info-button" title={tr("Infos détaillées")} aria-label={tr("Infos détaillées")}
            onClick={(e) => { e.stopPropagation(); onClick(); }}><Info size={15} /></button>
  );
}

// ---- Mises à jour ----

function UpdatesTab({ status, terminal, reload, setError, running, showInfo }: {
  status: Status; terminal: Terminal; reload: () => Promise<void>; setError: (e: string) => void; running: boolean; showInfo: (p: Package) => void;
}) {
  const { tr } = useTr();
  const excluded = useSettings((s) => s.brewExcluded);
  const setExcluded = useSettings((s) => s.setBrewExcluded);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [repairing, setRepairing] = useState<string | null>(null);

  const pkg = (id: string) => status.packages.find((p) => p.id === id);
  const updatesItself = (o: Outdated) => o.kind === "cask" && pkg(o.id)?.autoUpdates === true;
  const visible = status.outdated.filter((o) => !excluded.includes(o.id));
  const hidden = status.outdated.filter((o) => excluded.includes(o.id));
  // Une relecture retire de la sélection ce qui n'est plus dans la liste (mis à jour ou exclu)
  useEffect(() => {
    setSelected((s) => new Set([...s].filter((id) => status.outdated.some((o) => o.id === id) && !excluded.includes(id))));
  }, [status, excluded]);
  const allItems = visible.filter((o) => !o.pinned && !updatesItself(o));
  const selfUpdating = visible.filter(updatesItself).length;
  // Un paquet épinglé reste cochable (pour l'exclure), mais brew refuse de le mettre à jour
  const selectedUpgradable = [...selected].filter((id) => !visible.some((o) => o.id === id && o.pinned));
  const drift = (id: string): Drift | undefined => status.drifts.find((d) => d.id === id);
  const icons = useIcons([...visible, ...hidden].flatMap((o) => { const p = pkg(o.id); return p?.appPath ? [fileIcon(p.appPath)] : []; }), 22);
  const excludedIcons = useIcons(excluded.flatMap((id) => { const p = pkg(id); return p?.appPath ? [fileIcon(p.appPath)] : []; }), 28);

  const check = async () => {
    setChecking(true);
    try {
      await invoke("brew_update_index");
      setCheckedAt(new Date());
    } catch (e) {
      setError(tr("brew update a échoué : ") + String(e));
    }
    await reload();
    setChecking(false);
  };
  const upgradeAll = () => {
    // « brew upgrade » tout court s'il n'y a rien à écarter, sinon la liste explicite
    const plain = hidden.length === 0 && selfUpdating === 0 && !visible.some((o) => o.pinned);
    terminal("brew upgrade", plain ? { action: "upgrade", all: true } : { action: "upgrade", ids: allItems.map((o) => o.id) });
  };
  const { pick, toggleAll, allSelected, someSelected } = useMultiSelect(visible.map((o) => o.id), selected, setSelected);
  const exclude = (ids: string[]) => { setExcluded([...new Set([...excluded, ...ids])]); setSelected(new Set()); };

  return (
    <div className="settings-group fill-column">
      <div className="toolbar wrap">
        <button className="button" onClick={check} disabled={checking}>{checking ? <span className="spinner dark" /> : <RefreshCw size={14} aria-hidden="true" />}{checking ? "brew update…" : tr("Rechercher les mises à jour")}</button>
        {checkedAt && <span className="muted small">{tr("Vérifié à {{0}}", checkedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</span>}
        <span className="grow" />
        {selected.size > 0 && (
          <>
            <button className="button" onClick={() => exclude([...selected])}><Ban size={14} aria-hidden="true" />{selected.size === 1 ? tr("Exclure des mises à jour") : tr("Exclure les {{0}} des mises à jour", selected.size)}</button>
            <button className="button" disabled={running || selectedUpgradable.length === 0} title={selectedUpgradable.length < selected.size ? tr("Les paquets épinglés ne sont pas mis à jour.") : undefined}
                    onClick={() => terminal("brew upgrade", { action: "upgrade", ids: selectedUpgradable })}>{tr("Mettre à jour la sélection ({{0}})", selectedUpgradable.length)}</button>
          </>
        )}
        <button className="button primary" disabled={running || allItems.length === 0} onClick={upgradeAll}><ArrowUpCircle size={14} aria-hidden="true" />{tr("Tout mettre à jour")}</button>
      </div>

      {status.stuck.map((s) => (
        <div key={s.leftoverPath} className="error-banner warn-banner" role="status">
          <span><strong>{tr("La mise à jour de {{0}} est bloquée", s.cask)}</strong>{" "}{tr("Une ancienne copie de {{0}}, laissée par une mise à jour interrompue, empêche Homebrew de mettre l'app de côté (« It seems there is already an App at… »).", s.appName)}</span>
          <button className="button small" onClick={() => setRepairing(s.leftoverPath)}><Wrench size={13} aria-hidden="true" />{tr("Réparer…")}</button>
        </div>
      ))}

      {visible.length === 0 ? (
        // Même cadre que le tableau : les exclus restent en place quand la liste se vide
        <div className="table-wrap scroll empty-frame">
          <div className="empty-state ok"><CircleCheck size={28} /><strong>{tr("Tout est à jour")}</strong><p>{tr("D'après la dernière liste téléchargée. « Rechercher les mises à jour » la rafraîchit (brew update).")}</p></div>
        </div>
      ) : (
        <div className="table-wrap scroll">
          <table className="table">
            <thead><tr><th><SelectAllBox all={allSelected} some={someSelected} onToggle={toggleAll} /></th><th>{tr("Paquet")}</th><th>{tr("Installée")}</th><th /><th>{tr("Disponible")}</th><th /></tr></thead>
            <tbody>
              {visible.map((o) => {
                const p = pkg(o.id);
                const d = drift(o.id);
                return (
                  <tr key={o.id} className={selected.has(o.id) ? "selected" : ""} onClick={(e) => pick(o.id, e.shiftKey)}>
                    <td><input type="checkbox" checked={selected.has(o.id)} onChange={(e) => pick(o.id, withShift(e))} onClick={(e) => e.stopPropagation()} aria-label={o.name} /></td>
                    <td>
                      <div className="item-cell">
                        <PackageThumb icon={p?.appPath ? icons.get(fileIcon(p.appPath)) : null} />
                        <div className="item-cell-text">
                          <span className="name">{o.name}
                            {o.pinned && <span className="pill"><Pin size={10} /> {tr("épinglé")}</span>}
                            {updatesItself(o) && <span className="pill" title={tr("L'app se met à jour elle-même. « Tout mettre à jour » la laisse de côté.")}>{tr("se met à jour seule")}</span>}
                            {d?.isCurrent && <span className="pill ok" title={tr("L'app a été mise à jour sans Homebrew, qui ne le sait pas. La mettre à jour ici retélécharge la même version et remet Homebrew d'accord.")}>{tr("déjà à jour sur le Mac")}</span>}
                          </span>
                          <span className="muted small">{o.kind === "cask" ? tr("App (cask)") : tr("Formule")}{p?.description ? ` · ${p.description}` : ""}</span>
                        </div>
                      </div>
                    </td>
                    <td className="mono small">{o.installed}{d && <div className="muted" title={tr("Version réelle de l'app, si elle diffère de celle notée par Homebrew")}>{tr("Sur le Mac")} : {d.actual}</div>}</td>
                    <td className="muted">→</td>
                    <td className="mono small"><strong>{o.available}</strong></td>
                    <td className="num">{p && <InfoButton onClick={() => showInfo(p)} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selfUpdating > 0 && <p className="muted small">{selfUpdating === visible.length
        ? tr("Ces apps se mettent à jour seules : coche-les puis clique sur « Mettre à jour la sélection » pour forcer la MAJ.")
        : tr("Les apps qui se mettent à jour seules ne sont pas incluses : sélectionne-les pour les mettre à jour quand même.")}</p>}
      {excluded.length > 0 && (
        <section className="excluded-section">
          <div className="group-head">
            <h2 className="settings-title"><Ban size={16} aria-hidden="true" /> {tr("Exclus des mises à jour")}</h2>
            <span className="muted small">{hidden.length > 0 ? tr("{{0}} mise(s) à jour masquée(s) : paquet exclu", hidden.length) : tr("Aucune mise à jour en attente pour ces paquets")}</span>
          </div>
          <div className="excluded-grid">
            {excluded.map((id) => {
              const p = pkg(id);
              const o = hidden.find((x) => x.id === id);
              const img = p?.appPath ? excludedIcons.get(fileIcon(p.appPath)) : null;
              return (
                <article key={id} className={`excluded-card ${o ? "has-update" : ""}`} title={p?.description ?? undefined}>
                  {img ? <img src={img} width={28} height={28} alt="" /> : <span className="item-cell-icon big"><PackageIcon size={18} /></span>}
                  <div className="item-cell-text">
                    <span className="name">{p?.name ?? id.replace(/^(formula|cask):/, "")}</span>
                    <span className="muted small mono">{o ? `${o.installed} → ${o.available}` : p ? p.version : tr("Plus installé")}</span>
                  </div>
                  <button className="icon-button bordered" title={tr("Réintégrer aux mises à jour")} aria-label={tr("Réintégrer aux mises à jour")}
                          onClick={() => setExcluded(excluded.filter((x) => x !== id))}><Undo2 size={14} /></button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <ConfirmDialog open={repairing !== null} title={tr("Réparer…")}
        message={repairing ? tr("L'ancienne copie de {{0}} restée dans le Caskroom part à la Corbeille. L'app utilisée, dans /Applications, n'est pas touchée.", status.stuck.find((s) => s.leftoverPath === repairing)?.appName ?? "") : ""}
        confirmLabel={tr("Réparer et mettre à jour")}
        onConfirm={() => { const l = repairing!; setRepairing(null); const s = status.stuck.find((x) => x.leftoverPath === l); terminal(`brew upgrade --cask ${s?.cask ?? ""}`, { action: "repairUpgrade", leftover: l }); }}
        onCancel={() => setRepairing(null)} />
    </div>
  );
}

// ---- Installés ----

function InstalledTab({ status, terminal, running, showInfo }: { status: Status; terminal: Terminal; running: boolean; showInfo: (p: Package) => void }) {
  const { tr } = useTr();
  const excluded = useSettings((s) => s.brewExcluded);
  const setExcluded = useSettings((s) => s.setBrewExcluded);
  const [kind, setKind] = useState<"all" | "formula" | "cask">("all");
  const [mine, setMine] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uninstalling, setUninstalling] = useState<Package[] | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return status.packages.filter((p) => (kind === "all" || p.kind === kind) && (!mine || p.onRequest)
      && (!q || p.name.toLowerCase().includes(q) || (p.description ?? "").toLowerCase().includes(q)));
  }, [status, kind, mine, search]);
  const icons = useIcons(filtered.flatMap((p) => (p.appPath ? [fileIcon(p.appPath)] : [])), 22);
  const chosen = status.packages.filter((p) => selected.has(p.id));
  const single = chosen.length === 1 ? chosen[0] : null;
  const { pick, toggleAll, allSelected, someSelected } = useMultiSelect(filtered.map((p) => p.id), selected, setSelected);
  // Les paquets désinstallés sortent de la sélection
  useEffect(() => {
    setSelected((s) => new Set([...s].filter((id) => status.packages.some((p) => p.id === id))));
  }, [status]);

  return (
    <div className="settings-group fill-column">
      <div className="toolbar wrap">
        <div className="segmented" role="radiogroup">
          {([["all", "Tout"], ["formula", "Formules"], ["cask", "Apps"]] as const).map(([id, label]) => (
            <button key={id} role="radio" aria-checked={kind === id} className={kind === id ? "selected" : ""} onClick={() => setKind(id)}>{tr(label)}</button>
          ))}
        </div>
        <label className="toggle" title={tr("Masque les dépendances installées automatiquement par d'autres paquets")}>
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><span>{tr("Installés par moi")}</span>
        </label>
        <span className="grow" />
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Nom ou description")} aria-label={tr("Rechercher")} />
      </div>
      <div className="toolbar selection-bar">
        <span className="muted small">{chosen.length ? tr("{{0}} sélectionnés", chosen.length) : `${filtered.length} / ${status.packages.length}`}</span>
        <span className="grow" />
        {single?.kind === "formula" && <button className="button small" disabled={running} onClick={() => terminal("brew pin", { action: "pin", id: single.id })}><Pin size={13} aria-hidden="true" />{single.pinned ? tr("Désépingler") : tr("Épingler (bloquer les mises à jour)")}</button>}
        {chosen.length > 0 && (chosen.every((p) => excluded.includes(p.id))
          ? <button className="button small" onClick={() => setExcluded(excluded.filter((x) => !selected.has(x)))}>{tr("Réintégrer aux mises à jour")}</button>
          : <button className="button small" onClick={() => setExcluded([...new Set([...excluded, ...selected])])}><Ban size={13} aria-hidden="true" />{chosen.length === 1 ? tr("Exclure des mises à jour") : tr("Exclure les {{0}} des mises à jour", chosen.length)}</button>)}
        <button className="button small danger-outline" disabled={!chosen.length || running} onClick={() => setUninstalling(chosen)}><Trash2 size={13} aria-hidden="true" />{chosen.length > 1 ? tr("Désinstaller les {{0}}…", chosen.length) : tr("Désinstaller…")}</button>
      </div>
      {filtered.length === 0 ? <p className="empty-state">{tr("Aucun résultat")}</p> : (
        <div className="table-wrap scroll">
          <table className="table">
            <thead><tr><th><SelectAllBox all={allSelected} some={someSelected} onToggle={toggleAll} /></th><th>{tr("Paquet")}</th><th>Version</th><th>{tr("Installé le")}</th><th /></tr></thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className={selected.has(p.id) ? "selected" : ""} onClick={(e) => pick(p.id, e.shiftKey)}>
                  <td><input type="checkbox" checked={selected.has(p.id)} onChange={(e) => pick(p.id, withShift(e))} onClick={(e) => e.stopPropagation()} aria-label={p.name} /></td>
                  <td>
                    <div className="item-cell wide">
                      <PackageThumb icon={p.appPath ? icons.get(fileIcon(p.appPath)) : null} />
                      <div className="item-cell-text">
                        <span className="name">{p.name}
                          {p.outdated && <span className="pill warn">{tr("mise à jour")}</span>}
                          {!p.onRequest && <span className="pill">{tr("dépendance")}</span>}
                          {p.pinned && <span className="pill"><Pin size={10} /> {tr("épinglé")}</span>}
                          {excluded.includes(p.id) && <span className="pill">{tr("exclu")}</span>}
                        </span>
                        <span className="muted small desc">{p.kind === "cask" ? tr("App (cask)") : tr("Formule")}{p.description ? ` · ${p.description}` : ""}</span>
                      </div>
                    </div>
                  </td>
                  <td className="mono small">{p.version}</td>
                  <td className="small muted">{p.installedOn ? fmt.relativeDay(new Date(p.installedOn * 1000)) : "—"}</td>
                  <td className="num"><InfoButton onClick={() => showInfo(p)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {uninstalling && <UninstallDialog targets={uninstalling} onCancel={() => setUninstalling(null)}
        onConfirm={(zap, force) => { const t = uninstalling; setUninstalling(null); setSelected(new Set()); terminal("brew uninstall", { action: "uninstall", ids: t.map((p) => p.id), zap, force }); }} />}
    </div>
  );
}

function UninstallDialog({ targets, onCancel, onConfirm }: { targets: Package[]; onCancel: () => void; onConfirm: (zap: boolean, force: boolean) => void }) {
  const { tr } = useTr();
  const [zap, setZap] = useState(false);
  const [dependents, setDependents] = useState<Record<string, string[]> | null>(null);
  const formulae = targets.filter((p) => p.kind === "formula").map((p) => p.name);
  useEffect(() => {
    if (!formulae.length) { setDependents({}); return; }
    invoke<Record<string, string[]>>("brew_dependents", { formulae }).then(setDependents).catch(() => setDependents({}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const blocked = dependents ? Object.entries(dependents).filter(([name]) => formulae.includes(name)) : [];
  const title = targets.length === 1 ? `${tr("Désinstaller")} ${targets[0].name} ?` : tr("Désinstaller {{0}} paquets ?", targets.length);

  return (
    <Modal open title={title} danger submitLabel={blocked.length ? tr("Forcer la désinstallation") : tr("Désinstaller")} submitDisabled={dependents === null}
           onCancel={onCancel} onSubmit={() => onConfirm(zap, blocked.length > 0)}>
      {targets.some((p) => p.kind === "cask") && (
        <label className="toggle"><input type="checkbox" checked={zap} onChange={(e) => setZap(e.target.checked)} />
          <span>{tr("Suppression complète (--zap)")}<br /><span className="muted small">{tr("Efface aussi les préférences, caches et données de l'app. Irréversible : à éviter si tu comptes la réinstaller.")}</span></span></label>
      )}
      {dependents === null && <p className="muted small"><span className="spinner dark" /> {tr("Recherche des paquets qui en dépendent…")}</p>}
      {blocked.length > 0 && (
        <div className="error-banner warn-banner"><span><strong>{tr("D'autres paquets en ont besoin")}</strong>{" "}
          {blocked.map(([name, users]) => `${name} ← ${users.join(", ")}`).join(" · ")}<br />{tr("Si tu forces, ces paquets risquent de ne plus fonctionner.")}</span></div>
      )}
      <p className="muted small">{tr("Les dépendances devenues inutiles sont retirées ensuite (brew autoremove).")}</p>
    </Modal>
  );
}

// ---- Cohérence ----

function CoherenceTab({ status, terminal, reload, setError, setMessage, running, refreshKey }: {
  status: Status; terminal: Terminal; reload: () => Promise<void>; setError: (e: string) => void; setMessage: (m: string) => void; running: boolean; refreshKey: number;
}) {
  const { tr } = useTr();
  const [coherence, setCoherence] = useState<Coherence | null>(null);
  const [scanning, setScanning] = useState(false);
  const [trashing, setTrashing] = useState<{ path: string; managed: boolean } | null>(null);
  const [forgetting, setForgetting] = useState<Drift | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [replacing, setReplacing] = useState<string[] | null>(null);

  const scan = useCallback(async () => {
    setScanning(true);
    try { setCoherence(await invoke<Coherence>("brew_coherence")); setPicked(new Set()); } catch (e) { setError(String(e)); }
    setScanning(false);
  }, [setError]);
  // À l'ouverture de l'onglet, puis à chaque « Actualiser » de la vue
  useEffect(() => { scan(); }, [scan, refreshKey]);

  const drifts = status.drifts.filter((d) => !d.autoUpdates);
  const selfDrifts = status.drifts.length - drifts.length;
  const paths = [...drifts.map((d) => d.appPath), ...(coherence?.adoptable.map((a) => a.path) ?? []), ...(coherence?.duplicates.flatMap((d) => d.copies.map((c) => c.path)) ?? [])];
  const icons = useIcons(paths.map(fileIcon), 22);
  const icon = (path: string) => <PackageThumb icon={icons.get(fileIcon(path))} />;

  const adoptable = coherence?.adoptable ?? [];
  const matching = adoptable.filter((a) => a.versionMatches);
  const differing = adoptable.filter((a) => !a.versionMatches);
  const { pick, toggleAll, allSelected, someSelected } = useMultiSelect(adoptable.map((a) => a.path), picked, setPicked);
  /** Adopte ou remplace plusieurs apps ; un remplacement retélécharge l'app : confirmation d'abord. */
  const handle = (paths: string[]) => {
    if (paths.some((p) => differing.some((a) => a.path === p))) { setReplacing(paths); return; }
    run(paths);
  };
  const run = (paths: string[]) => {
    setReplacing(null);
    setPicked(new Set());
    terminal(paths.length === 1 ? `brew install --cask ${adoptable.find((a) => a.path === paths[0])?.cask ?? ""}` : tr("Confier {{0}} apps à Homebrew", paths.length),
             { action: "adoptMany", ids: paths });
  };

  const trash = async () => {
    const t = trashing!;
    setTrashing(null);
    try { await invoke("brew_trash_copy", { path: t.path }); setMessage(tr("« {{0}} » est dans la Corbeille.", t.path)); } catch (e) { setError(String(e)); }
    await reload(); await scan();
  };
  const forget = async () => {
    const d = forgetting!;
    setForgetting(null);
    try { await invoke("brew_forget", { cask: d.cask }); } catch (e) { setError(String(e)); }
    await reload(); await scan();
  };

  return (
    <div className="settings-group fill-column">
      <div className="toolbar">
        <span className="muted small">{tr("Compare ce que Homebrew a noté avec les apps vraiment présentes dans /Applications et ~/Applications.")}</span>
        <span className="grow" />
        {scanning && <span className="muted small"><span className="spinner dark" /> {tr("Analyse des apps…")}</span>}
      </div>
      <div className="fill-scroll">

        <h2 className="settings-title">{tr("Homebrew pas à jour")}</h2>
        <p className="muted small">{tr("Apps mises à jour sans Homebrew (DMG installé à la main…) : Homebrew croit qu'elles ont encore l'ancienne version.")}</p>
        {drifts.length === 0 ? <p className="ok-line"><CircleCheck size={15} />{tr("Homebrew connaît la bonne version de chaque app.")}</p> : (
          <div className="coherence-list">{drifts.map((d) => (
            <div key={d.id} className="coherence-row">
              {icon(d.appPath)}
              <div className="item-cell-text"><span className="name">{d.cask}</span><span className="muted small">{tr("Homebrew : {{0}} · sur le Mac : {{1}}", d.recorded, d.actual)}</span></div>
              <button className="button small" disabled={running} title={tr("Retélécharge la dernière version avec Homebrew pour qu'il note la bonne version")} onClick={() => terminal(`brew reinstall --cask ${d.cask}`, { action: "reinstallCask", id: d.id })}>{tr("Resynchroniser")}</button>
              <button className="button small" title={tr("Homebrew ne gère plus cette app. L'app elle-même n'est pas touchée.")} onClick={() => setForgetting(d)}>{tr("Oublier dans Homebrew…")}</button>
            </div>
          ))}</div>
        )}
        {selfDrifts > 0 && <p className="muted small">{tr("{{0}} app(s) qui se mettent à jour seules ont aussi une autre version que celle notée par Homebrew : c'est normal, rien à faire.", selfDrifts)}</p>}

        <h2 className="settings-title">{tr("Installées hors Homebrew")}</h2>
        <p className="muted small">{tr("Apps installées à la main alors qu'un cask existe. Confiées à Homebrew, elles apparaîtront dans les mises à jour. Les apps du Mac App Store et d'Apple sont ignorées.")}</p>
        {!coherence && scanning && <p className="loading">{tr("Chargement")}</p>}
        {coherence?.catalogMissing && <div className="notice">{tr("Catalogue des casks introuvable : « Rechercher les mises à jour » dans l'onglet Mises à jour le télécharge.")}</div>}
        {coherence && !coherence.catalogMissing && coherence.adoptable.length === 0 && <p className="ok-line"><CircleCheck size={15} />{tr("Aucune app installée à la main n'a de cask.")}</p>}
        {adoptable.length > 0 && (
          <div className="toolbar wrap">
            <label className="toggle">
              <SelectAllBox all={allSelected} some={someSelected} onToggle={toggleAll} />
              <span>{picked.size ? tr("{{0}} sélectionnées", picked.size) : tr("Tout sélectionner")}</span>
            </label>
            <span className="grow" />
            {picked.size > 0 && <button className="button primary" disabled={running} onClick={() => handle([...picked])}>{tr("Traiter la sélection ({{0}})", picked.size)}</button>}
            <button className="button" disabled={running || matching.length === 0} onClick={() => handle(matching.map((a) => a.path))}>{tr("Tout confier à Homebrew")}{matching.length > 0 && <span className="tab-count">{matching.length}</span>}</button>
            <button className="button" disabled={running || differing.length === 0} onClick={() => handle(differing.map((a) => a.path))}>{tr("Tout remplacer par la version Homebrew")}{differing.length > 0 && <span className="tab-count">{differing.length}</span>}</button>
          </div>
        )}
        {coherence && coherence.adoptable.length > 0 && (
          <div className="coherence-list">{coherence.adoptable.map((a) => (
            <div key={a.path} className={`coherence-row ${picked.has(a.path) ? "selected" : ""}`} onClick={(e) => pick(a.path, e.shiftKey)}>
              <input type="checkbox" checked={picked.has(a.path)} onChange={(e) => pick(a.path, withShift(e))} onClick={(e) => e.stopPropagation()} aria-label={a.name} />
              {icon(a.path)}
              <div className="item-cell-text"><span className="name">{a.name.replace(/\.app$/, "")}</span>
                <span className="muted small">{a.versionMatches ? tr("Cask « {{0}} » · version {{1}}", a.cask, a.version) : tr("Cask « {{0}} » · sur le Mac : {{1}} · cask : {{2}}", a.cask, a.version, a.caskVersion)}</span></div>
              <button className="button small" disabled={running} title={a.versionMatches ? tr("Homebrew reprend l'app telle quelle, sans rien retélécharger") : tr("Les versions diffèrent : Homebrew installe la sienne à la place de l'app actuelle")}
                      onClick={(e) => { e.stopPropagation(); handle([a.path]); }}>{a.versionMatches ? tr("Confier à Homebrew") : tr("Remplacer par la version Homebrew")}</button>
            </div>
          ))}</div>
        )}

        <h2 className="settings-title">{tr("Apps en double")}</h2>
        <p className="muted small">{tr("La même app présente à plusieurs endroits (même identifiant).")}</p>
        {coherence && coherence.duplicates.length === 0 && <p className="ok-line"><CircleCheck size={15} />{tr("Aucune app en double.")}</p>}
        {coherence?.duplicates.map((d) => (
          <div key={d.bundleId} className="coherence-list">
            {d.copies.map((c) => (
              <div key={c.path} className="coherence-row">
                {icon(c.path)}
                <div className="item-cell-text"><span className="name">{d.name.replace(/\.app$/, "")} <span className="mono small muted">{c.version}</span>{c.cask && <span className="pill">cask {c.cask}</span>}</span><span className="muted small mono">{c.path.replace(/^\/Users\/[^/]+/, "~")}</span></div>
                <button className="button small" onClick={() => revealItemInDir(c.path)}>{tr("Afficher")}</button>
                <button className="button small danger-outline" onClick={() => setTrashing({ path: c.path, managed: !!c.cask })}>{tr("Corbeille…")}</button>
              </div>
            ))}
          </div>
        ))}
      </div>

      <ConfirmDialog open={trashing !== null} title={tr("Mettre cette copie à la Corbeille ?")}
        message={trashing ? (trashing.managed ? tr("{{0}}\n\nC'est la copie gérée par Homebrew : il ne pourra plus la mettre à jour. Garde plutôt celle-ci et supprime l'autre.", trashing.path) : tr("{{0}}\n\nTu pourras la récupérer dans la Corbeille.", trashing.path)) : ""}
        confirmLabel={tr("Mettre à la Corbeille")} onConfirm={trash} onCancel={() => setTrashing(null)} />
      <ConfirmDialog open={replacing !== null}
        title={tr("Remplacer par la version Homebrew ?")}
        message={replacing ? tr("Homebrew retélécharge et installe sa version à la place de : {{0}}. Les réglages et données des apps sont conservés.", adoptable.filter((a) => replacing.includes(a.path) && !a.versionMatches).map((a) => `${a.name.replace(/\.app$/, "")} (${a.version} → ${a.caskVersion})`).join(", ")) : ""}
        confirmLabel={tr("Remplacer")} onConfirm={() => replacing && run(replacing)} onCancel={() => setReplacing(null)} />
      <ConfirmDialog open={forgetting !== null} title={tr("Oublier dans Homebrew")}
        message={forgetting ? tr("Homebrew considérera l'app comme non installée : il ne la mettra plus à jour et ne pourra plus la désinstaller. {{0}} n'est pas touchée, tu la mets à jour par elle-même.\n\nSeul le registre de Homebrew (Caskroom/{{1}}) part à la Corbeille.", forgetting.appPath, forgetting.cask) : ""}
        confirmLabel={tr("Oublier dans Homebrew")} onConfirm={forget} onCancel={() => setForgetting(null)} />
    </div>
  );
}

// ---- Services ----

function ServicesTab({ status, reload, setError }: { status: Status; reload: () => Promise<void>; setError: (e: string) => void }) {
  const { tr } = useTr();
  const [busy, setBusy] = useState<string | null>(null);
  const statusTitle = (s: Status["services"][number]) => {
    switch (s.status) {
      case "started": return tr("En cours");
      case "scheduled": return tr("Planifié");
      case "stopped": return tr("Arrêté");
      case "none": return tr("Non lancé");
      case "error": return s.exitCode != null ? tr("Erreur (code {{0}})", s.exitCode) : tr("Erreur");
      default: return s.status;
    }
  };
  const act = async (name: string, action: string) => {
    setBusy(name);
    try { await invoke("brew_service", { name, action }); } catch (e) { setError(String(e)); }
    await reload();
    setBusy(null);
  };
  if (status.services.length === 0) {
    return <div className="empty-state"><strong>{tr("Aucun service")}</strong><p>{tr("Aucun paquet installé ne propose de service (PostgreSQL, Redis, nginx…).")}</p></div>;
  }
  return (
    <div className="table-wrap scroll">
      <table className="table">
        <thead><tr><th>Service</th><th>{tr("État")}</th><th>{tr("Utilisateur")}</th><th /></tr></thead>
        <tbody>
          {status.services.map((s) => {
            const on = s.status === "started" || s.status === "scheduled";
            return (
              <tr key={s.name}>
                <td><strong>{s.name}</strong>{s.file && <div className="muted small mono">{s.file.replace(/^\/Users\/[^/]+/, "~")}</div>}</td>
                <td><span className="state"><span className="dot" style={{ background: on ? "var(--level-ok)" : s.status === "error" ? "var(--level-high)" : "var(--track)" }} />{statusTitle(s)}</span></td>
                <td className="muted">{s.user ?? "—"}</td>
                <td className="num nowrap">
                  {busy === s.name && <span className="spinner dark" />}
                  {on ? (
                    <>
                      <button className="button small" disabled={busy !== null} onClick={() => act(s.name, "restart")}>{tr("Redémarrer")}</button>{" "}
                      <button className="button small" disabled={busy !== null} onClick={() => act(s.name, "stop")}>{tr("Arrêter")}</button>
                    </>
                  ) : <button className="button small" disabled={busy !== null} onClick={() => act(s.name, "start")}>{tr("Démarrer")}</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- Entretien ----

function MaintenanceTab({ status, terminal, running }: { status: Status; terminal: Terminal; running: boolean }) {
  const { tr } = useTr();
  const [info, setInfo] = useState<Maintenance | null>(null);
  useEffect(() => { invoke<Maintenance>("brew_maintenance").then(setInfo).catch(() => setInfo({ cleanup: null, autoremove: [] })); }, [status]);

  return (
    <div className="tile-grid maintenance-cards">
      <section className="card">
        <h2 className="card-title">{tr("Nettoyer (brew cleanup)")}</h2>
        <p className="muted small">{tr("Supprime les anciennes versions et les téléchargements en cache.")}</p>
        <div className="value-row"><span>{tr("Espace récupérable")}</span><span className="value">{!info ? <span className="spinner dark" />
          : info.cleanup ? info.cleanup
          : <span className="ok-text">{fmt.bytes(0)}</span>}</span></div>
        <button className="button" disabled={running || !info?.cleanup} onClick={() => terminal("brew cleanup", { action: "cleanup" })}>{tr("Nettoyer (brew cleanup)")}</button>
      </section>
      <section className="card">
        <h2 className="card-title">{tr("Dépendances inutiles")}</h2>
        <p className="muted small">{tr("Dépendances qui ne servent plus à aucun paquet installé.")}</p>
        {info ? (info.autoremove.length ? <p className="mono small">{info.autoremove.join(", ")}</p> : <p className="ok-line"><CircleCheck size={15} />{tr("Aucune")}</p>) : <span className="spinner dark" />}
        <button className="button" disabled={running || !info?.autoremove.length} onClick={() => terminal("brew autoremove", { action: "autoremove" })}>{tr("Les supprimer (brew autoremove)")}</button>
      </section>
      <section className="card">
        <h2 className="card-title">{tr("Diagnostic")}</h2>
        <p className="muted small">{tr("Vérifie l'installation de Homebrew et signale les problèmes de configuration.")}</p>
        <div className="value-row"><span>{tr("Emplacement")}</span><span className="value mono small">{status.prefix}</span></div>
        <button className="button" disabled={running} onClick={() => terminal("brew doctor", { action: "doctor" })}><TriangleAlert size={14} aria-hidden="true" />{tr("Lancer brew doctor")}</button>
      </section>
    </div>
  );
}
