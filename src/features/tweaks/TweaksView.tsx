import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { RefreshCw, RotateCcw } from "lucide-react";
import { useTr } from "../../i18n";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { SymbolIcon } from "../../ui/Icon";

type Kind =
  | { type: "toggle"; default: boolean; inverted: boolean }
  | { type: "choice"; options: [string, string][]; default: string }
  | { type: "number"; default: number; min: number; max: number; step: number; unit: string; input_max: number | null }
  | { type: "folder"; default: string };
type Tweak = { id: string; title: string; detail: string | null; domain: string; key: string; kind: Kind; relaunch: string | null };
type Group = { id: string; title: string; symbol: string; tweaks: Tweak[] };
type Maintenance = { id: string; title: string; detail: string; symbol: string; needsAdmin: boolean };
type Value = boolean | number | string;

/** Hauteur approximative d'une carte, en lignes, pour équilibrer les colonnes. */
function weight(group: Group) {
  return 1.2 + group.tweaks.reduce((sum, t) => sum + 1 + (t.detail ? 0.7 : 0) + (t.kind.type === "number" ? 0.3 : 0), 0);
}

/** Répartit les cartes en colonnes de hauteurs voisines (chaque carte va dans la plus courte). */
function columnsOf(groups: Group[], count: number): Group[][] {
  const columns: Group[][] = Array.from({ length: count }, () => []);
  const heights = new Array(count).fill(0);
  for (const group of [...groups].sort((a, b) => weight(b) - weight(a))) {
    const shortest = heights.indexOf(Math.min(...heights));
    columns[shortest].push(group);
    heights[shortest] += weight(group);
  }
  return columns;
}

/** Réglages cachés de macOS (portage de TweaksView.swift). */
export function TweaksView() {
  const { tr } = useTr();
  const [catalog, setCatalog] = useState<{ groups: Group[]; maintenance: Maintenance[] } | null>(null);
  const [values, setValues] = useState<Record<string, Value>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Maintenance | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Nombre de colonnes selon la largeur disponible (380 px au moins par colonne)
  const grid = useRef<HTMLDivElement>(null);
  const [columnCount, setColumnCount] = useState(3);
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setColumnCount(Math.max(1, Math.min(3, Math.floor((entry.contentRect.width + 12) / 392)))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const reload = () => invoke<Record<string, Value>>("tweaks_values").then(setValues).catch((e) => setError(String(e)));
  useEffect(() => {
    invoke<{ groups: Group[]; maintenance: Maintenance[] }>("tweaks_catalog").then(setCatalog).catch((e) => setError(String(e)));
    reload();
  }, []);

  /** Sans valeur : revient au réglage de macOS. */
  const apply = async (tweak: Tweak, value: Value | null) => {
    setBusy(tweak.id);
    setMessage(null);
    if (value !== null) setValues((v) => ({ ...v, [tweak.id]: value }));
    try {
      const relaunched = await invoke<string | null>("tweaks_set", { id: tweak.id, value });
      setMessage(relaunched
        ? tr("« {{0}} » appliqué ({{1}} relancé).", tr(tweak.title), relaunched)
        : tr("« {{0}} » appliqué. Certaines apps doivent être relancées pour en tenir compte.", tr(tweak.title)));
    } catch (e) {
      setError(tr("Échec : ") + String(e));
    }
    await reload();
    setBusy(null);
  };

  const runMaintenance = async (action: Maintenance) => {
    setConfirm(null);
    setBusy(action.id);
    setMessage(null);
    try {
      await invoke("tweaks_maintenance", { id: action.id });
      setMessage(tr("« {{0}} » : terminé.", tr(action.title)));
    } catch (e) {
      setError(String(e));
    }
    setBusy(null);
  };

  const chooseFolder = async (tweak: Tweak, current: string) => {
    const chosen = await open({ directory: true, multiple: false, defaultPath: current });
    if (typeof chosen === "string") apply(tweak, chosen);
  };

  const control = (tweak: Tweak) => {
    const value = values[tweak.id];
    const disabled = busy === tweak.id;
    switch (tweak.kind.type) {
      case "toggle":
        return <input type="checkbox" className="switch" checked={value === true} disabled={disabled} onChange={(e) => apply(tweak, e.target.checked)} aria-label={tr(tweak.title)} />;
      case "choice":
        return (
          <select className="input" value={String(value ?? tweak.kind.default)} disabled={disabled} onChange={(e) => apply(tweak, e.target.value)} aria-label={tr(tweak.title)}>
            {tweak.kind.options.map(([label, v]) => <option key={v} value={v}>{label}</option>)}
          </select>
        );
      case "number": {
        const k = tweak.kind;
        const n = typeof value === "number" ? value : k.default;
        return (
          <span className="number-control">
            <input type="range" min={k.min} max={k.max} step={k.step} value={n} disabled={disabled} aria-label={tr(tweak.title)}
                   onChange={(e) => setValues((v) => ({ ...v, [tweak.id]: Number(e.target.value) }))}
                   onPointerUp={(e) => apply(tweak, Number((e.target as HTMLInputElement).value))}
                   onKeyUp={(e) => apply(tweak, Number((e.target as HTMLInputElement).value))} />
            {k.input_max === null ? <span className="mono small">{n.toFixed(1)} {k.unit}</span> : (
              <span className="mono small number-field">
                {/* La clé recrée le champ quand la valeur change ailleurs (curseur, retour au défaut) */}
                <input key={n} type="text" inputMode="decimal" className="input" defaultValue={Number(n.toFixed(2))} disabled={disabled} aria-label={tr(tweak.title)}
                       onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                       onBlur={(e) => {
                         const text = e.currentTarget.value.trim().replace(",", ".");
                         const typed = Number(text);
                         if (text && typed >= k.min && typed <= k.input_max! && typed !== Number(n.toFixed(2))) apply(tweak, typed);
                         else e.currentTarget.value = String(Number(n.toFixed(2)));
                       }} />
                {k.unit}
              </span>
            )}
          </span>
        );
      }
      case "folder": {
        const path = String(value ?? tweak.kind.default);
        return (
          <span className="folder-control">
            <span className="mono small path" title={path}>{path.replace(/^\/Users\/[^/]+/, "~")}</span>
            <button className="button small" disabled={disabled} onClick={() => chooseFolder(tweak, path)}>{tr("Choisir…")}</button>
          </span>
        );
      }
    }
  };

  return (
    <div className="page">
      <div className="toolbar">
        <span className="muted small">{tr("Ces réglages n'existent pas dans Réglages Système. Ils sont écrits avec « defaults » et l'app concernée est relancée.")}</span>
        <span className="grow" />
        <button className="button" onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!catalog && !error && <p className="loading">{tr("Chargement")}</p>}

      <div className="tweak-grid" ref={grid}>
        {catalog && columnsOf(catalog.groups, columnCount).map((column, index) => (
          <div key={index} className="tweak-column">
          {column.map((g) => (
          <section key={g.id} className="card tweak-card">
            <h2 className="card-title with-icon"><SymbolIcon symbol={g.symbol} size={16} />{tr(g.title)}</h2>
            {g.tweaks.map((t) => (
              <div key={t.id} className="tweak-row">
                <div className="tweak-text">
                  <span>{tr(t.title)}</span>
                  {t.detail && <span className="muted small">{tr(t.detail)}</span>}
                  <span className="mono tiny muted">{t.domain} {t.key}</span>
                </div>
                <div className="tweak-control">
                  {control(t)}
                  <button className="icon-button" title={tr("Revenir au réglage de macOS")} aria-label={tr("Revenir au réglage de macOS")} disabled={busy === t.id} onClick={() => apply(t, null)}>
                    <RotateCcw size={13} />
                  </button>
                </div>
              </div>
            ))}
          </section>
          ))}
          </div>
        ))}
      </div>

      {catalog && (
        <section className="settings-group">
          <h2 className="settings-title">{tr("Maintenance")}</h2>
          <div className="tile-grid">
            {catalog.maintenance.map((m) => (
              <button key={m.id} className="tile" disabled={busy === m.id} onClick={() => (m.needsAdmin ? setConfirm(m) : runMaintenance(m))}>
                <span className="tile-icon"><SymbolIcon symbol={m.symbol} /></span>
                <span className="tile-text">
                  <strong>{tr(m.title)}{m.needsAdmin && <span className="pill">{tr("Admin")}</span>}</strong>
                  <span>{tr(m.detail)}</span>
                </span>
                {busy === m.id && <span className="spinner dark" />}
              </button>
            ))}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? tr(confirm.title) + " ?" : ""}
        message={confirm ? tr(confirm.detail) + tr(" Touch ID ou ton mot de passe te seront demandés une fois.") : ""}
        confirmLabel={tr("Lancer")}
        onConfirm={() => confirm && runMaintenance(confirm)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
