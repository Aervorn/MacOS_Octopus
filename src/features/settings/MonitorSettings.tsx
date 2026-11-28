import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CircleAlert, CircleCheck, CircleHelp, RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import {
  CHECKS, FREQUENCIES, NOTIFICATION_SETTINGS_URL, monitorApi, useMonitor,
  type CheckId, type Finding, type NotificationPermission,
} from "../../lib/monitor";

type Tr = (key: string, ...args: (string | number)[]) => string;

/** « toutes les 6 h », « chaque jour », « chaque semaine » */
function frequencyLabel(hours: number, tr: Tr) {
  if (hours === 1) return tr("Toutes les heures");
  if (hours < 24) return tr("Toutes les {{0}} h", hours);
  if (hours === 24) return tr("Chaque jour");
  if (hours === 168) return tr("Chaque semaine");
  return tr("Tous les {{0}} jours", hours / 24);
}

/** Résumé d'un résultat, comme dans le menu de la barre des menus. */
function findingText(f: Finding, tr: Tr) {
  switch (f.check) {
    case "homebrew": return f.count > 1 ? tr("{{0}} mises à jour", f.count) : tr("1 mise à jour");
    case "mole": return tr("Mole {{0}} disponible", f.items[0] ?? "");
    case "disk": return tr("{{0}} libres", fmt.bytes(f.bytes));
    case "security": return f.count > 1 ? tr("{{0}} points à revoir", f.count) : tr("1 point à revoir");
    case "cleanup": return tr("{{0}} récupérables", fmt.bytes(f.bytes));
    case "launchItems": return f.count > 1 ? tr("{{0}} nouveaux éléments", f.count) : tr("1 nouvel élément");
    case "macos": return f.count > 1 ? tr("{{0}} mises à jour", f.count) : tr("1 mise à jour");
  }
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Réglages : barre des menus, ouverture à la connexion, notifications et surveillance. */
export function MonitorSettings() {
  const { tr } = useTr();
  const { info, update } = useMonitor();
  const [permission, setPermission] = useState<NotificationPermission>("unknown");
  const [autostart, setAutostart] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  useEffect(() => {
    monitorApi.permission().then(setPermission).catch(() => {});
    monitorApi.autostart().then(setAutostart).catch(() => {});
    // L'autorisation se change dans Réglages Système : relue au retour dans Octopus
    const refresh = () => monitorApi.permission().then(setPermission).catch(() => {});
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  if (!info) return null;
  const { settings, findings, busy, lastRun } = info;

  const toggleAutostart = async (enabled: boolean) => {
    setAutostartError(null);
    try { setAutostart(await monitorApi.setAutostart(enabled)); } catch (e) { setAutostartError(String(e)); }
  };
  const askPermission = async () => {
    // Une seule demande possible : ensuite, c'est dans Réglages Système
    if (permission === "notDetermined") setPermission(await monitorApi.requestPermission().catch(() => "unknown" as const));
    else openUrl(NOTIFICATION_SETTINGS_URL).catch(() => {});
  };
  const setCheck = (id: CheckId, change: Partial<{ enabled: boolean; everyHours: number }>) =>
    update({ checks: { ...settings.checks, [id]: { ...settings.checks[id], ...change } } });
  const enableMonitoring = (monitoring: boolean) => {
    update({ monitoring });
    // Sans autorisation, les notifications n'arriveraient jamais : on la demande tout de suite
    if (monitoring && permission === "notDetermined") askPermission();
  };

  return (
    <>
      <section className="settings-group">
        <h2 className="settings-title">{tr("Barre des menus et notifications")}</h2>
        <div className="card tweak-card monitor-card">
          <div className="tweak-row">
            <div className="tweak-text">
              <span>{tr("Garder Octopus dans la barre des menus")}</span>
              <span className="muted small">{tr("Fermer la fenêtre la masque et retire Octopus du Dock : il continue de surveiller ton Mac. ⌘Q le quitte.")}</span>
              {settings.menuBar && <span className="muted small">{tr("Si Octopus se ferme quand tu fermes sa fenêtre, une app qui quitte automatiquement les apps sans fenêtre en est sans doute la cause : ajoute Octopus à ses exceptions.")}</span>}
            </div>
            <input type="checkbox" className="switch" checked={settings.menuBar} onChange={(e) => update({ menuBar: e.target.checked })} aria-label={tr("Garder Octopus dans la barre des menus")} />
          </div>
          <div className="tweak-row">
            <div className="tweak-text">
              <span>{tr("Ouvrir à l'ouverture de session")}</span>
              <span className="muted small">{settings.menuBar ? tr("Octopus démarre directement dans la barre des menus, sans fenêtre.") : tr("Octopus s'ouvre avec sa fenêtre. Active la barre des menus pour qu'il démarre discrètement.")}</span>
              {autostartError && <span className="small warn">{autostartError}</span>}
            </div>
            <input type="checkbox" className="switch" checked={autostart} onChange={(e) => toggleAutostart(e.target.checked)} aria-label={tr("Ouvrir à l'ouverture de session")} />
          </div>
          <div className="tweak-row">
            {permission === "authorized" ? <CircleCheck size={18} className="ok-icon" /> : permission === "denied" ? <CircleAlert size={18} className="warn" /> : <CircleHelp size={18} className="muted" />}
            <div className="tweak-text">
              <span>{tr("Notifications")}</span>
              <span className="muted small">
                {permission === "authorized" ? tr("Autorisées. Octopus ne te prévient que s'il y a quelque chose à faire.")
                  : permission === "denied" ? tr("Refusées dans Réglages Système : aucune notification n'arrivera.")
                  : permission === "notDetermined" ? tr("macOS te demandera de les autoriser.")
                  : tr("État inconnu (Octopus lancé hors de son app).")}
              </span>
            </div>
            <div className="tweak-control">
              {permission !== "authorized" && <button className={`button small ${permission === "denied" ? "primary" : ""}`} onClick={askPermission}>{permission === "notDetermined" ? tr("Autoriser…") : tr("Réglages…")}</button>}
              <button className="button small" onClick={() => monitorApi.testNotification().catch(() => {})}>{tr("Tester")}</button>
            </div>
          </div>
          <div className="tweak-row">
            <div className="tweak-text">
              <span>{tr("Ne pas déranger la nuit")}</span>
              <span className="muted small">{tr("Les notifications attendent la fin de la plage. Les vérifications continuent.")}</span>
            </div>
            <div className="tweak-control">
              <select className="input" value={settings.quietStart} disabled={!settings.quietHours} onChange={(e) => update({ quietStart: Number(e.target.value) })} aria-label={tr("Début")}>
                {HOURS.map((h) => <option key={h} value={h}>{tr("{{0}} h", h)}</option>)}
              </select>
              <span className="muted small">→</span>
              <select className="input" value={settings.quietEnd} disabled={!settings.quietHours} onChange={(e) => update({ quietEnd: Number(e.target.value) })} aria-label={tr("Fin")}>
                {HOURS.map((h) => <option key={h} value={h}>{tr("{{0}} h", h)}</option>)}
              </select>
              <input type="checkbox" className="switch" checked={settings.quietHours} onChange={(e) => update({ quietHours: e.target.checked })} aria-label={tr("Ne pas déranger la nuit")} />
            </div>
          </div>
        </div>
      </section>

      <section className="settings-group">
        <h2 className="settings-title">{tr("Surveillance")}</h2>
        <div className="card tweak-card monitor-card">
          <div className="tweak-row">
            <div className="tweak-text">
              <span><strong>{tr("Surveiller en arrière-plan")}</strong></span>
              <span className="muted small">{tr("Octopus vérifie ce que tu choisis ci-dessous, tant qu'il est ouvert (fenêtre ou barre des menus), et te prévient par une notification.")}</span>
            </div>
            <div className="tweak-control">
              <button className="button small" disabled={!settings.monitoring || busy} onClick={() => monitorApi.checkNow().catch(() => {})}>
                {busy ? <span className="spinner dark" /> : <RefreshCw size={13} aria-hidden="true" />}{busy ? tr("Vérification…") : tr("Vérifier maintenant")}
              </button>
              <input type="checkbox" className="switch" checked={settings.monitoring} onChange={(e) => enableMonitoring(e.target.checked)} aria-label={tr("Surveiller en arrière-plan")} />
            </div>
          </div>
          {CHECKS.map((c) => {
            const check = settings.checks[c.id];
            const finding = findings.find((f) => f.check === c.id);
            const last = lastRun[c.id];
            const disabled = !settings.monitoring;
            return (
              <div key={c.id} className={`tweak-row ${disabled ? "dimmed" : ""}`}>
                <div className="tweak-text">
                  <span>{tr(c.title)}</span>
                  <span className="muted small">{tr(c.detail)}</span>
                  {settings.monitoring && check.enabled && (
                    <span className="small">
                      {finding ? <span className="warn">{findingText(finding, tr)}</span> : last ? <span className="ok-text">{tr("Rien à signaler")}</span> : <span className="muted">{tr("Pas encore vérifié")}</span>}
                      {last ? <span className="muted"> · {tr("vérifié {{0}}", fmt.relativeDay(new Date(last * 1000)))}</span> : null}
                    </span>
                  )}
                </div>
                <div className="tweak-control">
                  {c.id === "disk" && (
                    <label className="threshold muted small">{tr("sous")}
                      <input className="input" type="number" min={1} max={2000} value={settings.diskThresholdGb} disabled={disabled || !check.enabled}
                        onChange={(e) => e.target.value && update({ diskThresholdGb: Math.max(1, Number(e.target.value)) })} /> {tr("Go")}
                    </label>
                  )}
                  {c.id === "cleanup" && (
                    <label className="threshold muted small">{tr("dès")}
                      <input className="input" type="number" min={1} max={2000} value={settings.cleanupThresholdGb} disabled={disabled || !check.enabled}
                        onChange={(e) => e.target.value && update({ cleanupThresholdGb: Math.max(1, Number(e.target.value)) })} /> {tr("Go")}
                    </label>
                  )}
                  <select className="input" value={check.everyHours} disabled={disabled || !check.enabled} onChange={(e) => setCheck(c.id, { everyHours: Number(e.target.value) })} aria-label={tr("Fréquence")}>
                    {FREQUENCIES.map((h) => <option key={h} value={h}>{frequencyLabel(h, tr)}</option>)}
                  </select>
                  <input type="checkbox" className="switch" checked={check.enabled} disabled={disabled} onChange={(e) => setCheck(c.id, { enabled: e.target.checked })} aria-label={tr(c.title)} />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
