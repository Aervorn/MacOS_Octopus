import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { useSettings, type LanguageChoice, type ThemeChoice } from "../../lib/settings";
import { ToolHeader } from "../../ui/ToolHeader";
import { useUpdater } from "../../lib/updater";
import { releaseNotes } from "../../app/UpdateBanner";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useAbout } from "../../app/AboutDialog";
import { CircleCheck, CircleHelp, CircleAlert } from "lucide-react";
import { FULL_DISK_ACCESS_URL, usePermissions } from "../../lib/permissions";
import { MonitorSettings } from "./MonitorSettings";

const THEMES: { id: ThemeChoice; label: string; swatch: [string, string] }[] = [
  { id: "systeme", label: "Système", swatch: ["#eef0f4", "#000000"] },
  { id: "clair", label: "Clair", swatch: ["#eef0f4", "#ffffff"] },
  { id: "noir", label: "Noir", swatch: ["#000000", "#111111"] },
  { id: "abyssal", label: "Abyssal", swatch: ["#0b0b1a", "#15152c"] },
];

const LANGUAGES: { id: LanguageChoice; label: string }[] = [
  { id: "systeme", label: "Comme macOS" },
  { id: "fr", label: "Français" },
  { id: "en", label: "Anglais" },
];

export function SettingsView() {
  const { tr } = useTr();
  const { theme, language, setTheme, setLanguage } = useSettings();
  const info = useApp((s) => s.info);
  const updater = useUpdater();
  const { fullDiskAccess, appPath } = usePermissions();

  return (
    <div className="page">
      <ToolHeader symbol="gearshape" color="gray" title={tr("Réglages")} subtitle={info ? tr("Version {{0}}", info.version) : null} />
      <section className="settings-group">
        <h2 className="settings-title">{tr("Thème")}</h2>
        <div className="theme-grid" role="radiogroup" aria-label={tr("Thème")}>
          {THEMES.map((t) => (
            <button key={t.id} role="radio" aria-checked={theme === t.id} className={`theme-option ${theme === t.id ? "selected" : ""}`} onClick={() => setTheme(t.id)}>
              <span className="theme-swatch" style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 50%, ${t.swatch[1]} 50%)` }} />
              {tr(t.label)}
            </button>
          ))}
        </div>
      </section>
      <section className="settings-group">
        <h2 className="settings-title">{tr("Langue")}</h2>
        <div className="segmented" role="radiogroup" aria-label={tr("Langue")}>
          {LANGUAGES.map((l) => (
            <button key={l.id} role="radio" aria-checked={language === l.id} className={language === l.id ? "selected" : ""} onClick={() => setLanguage(l.id)}>
              {tr(l.label)}
            </button>
          ))}
        </div>
      </section>
      <MonitorSettings />
      <section className="settings-group">
        <h2 className="settings-title">{tr("Autorisations")}</h2>
        <div className="update-settings">
          {fullDiskAccess === "granted" ? <CircleCheck size={20} className="ok-icon" /> : fullDiskAccess === "missing" ? <CircleAlert size={20} className="warn" /> : <CircleHelp size={20} className="muted" />}
          <div className="item-cell-text">
            <strong>{tr("Accès complet au disque")}</strong>
            <span className="muted small">{tr("Permet à Mole de nettoyer les dossiers protégés, et aux vérifications de sécurité de lire les journaux système. Les commandes lancées par Octopus héritent de ses autorisations.")}</span>
          </div>
          <button className={`button ${fullDiskAccess === "missing" ? "primary" : ""}`} onClick={() => openUrl(FULL_DISK_ACCESS_URL).catch(() => {})}>{fullDiskAccess === "granted" ? tr("Réglages…") : tr("Autoriser…")}</button>
        </div>
        {fullDiskAccess !== "granted" && appPath && (
          <p className="muted small">{tr("Si Octopus n'est pas dans la liste : clique sur « + », ou fais-le glisser depuis le Finder.")}{" "}
            <button className="link-button small" onClick={() => revealItemInDir(appPath)}>{tr("Afficher Octopus dans le Finder")}</button></p>
        )}
      </section>
      <section className="settings-group">
        <h2 className="settings-title">{tr("Mises à jour")}</h2>
        <div className="update-settings">
          <div className="item-cell-text">
            <strong>{info ? tr("Version {{0}}", info.version) : "—"}</strong>
            <span className="muted small">
              {updater.checking ? tr("Recherche en cours…")
                : updater.update ? tr("Octopus {{0}} est disponible", updater.update.version)
                : updater.error ? tr("Impossible de vérifier : {{0}}", updater.error)
                : updater.lastCheck ? tr("À jour (vérifié à {{0}})", updater.lastCheck.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))
                : tr("Octopus vérifie au lancement, puis chaque jour.")}
            </span>
          </div>
          {updater.update
            ? <button className="button primary" disabled={updater.progress !== null} onClick={updater.install}>{updater.progress !== null ? `${Math.round(updater.progress * 100)} %` : tr("Installer et relancer")}</button>
            : <button className="button" disabled={updater.checking} onClick={updater.checkNow}>{updater.checking && <span className="spinner dark" />}{tr("Rechercher les mises à jour")}</button>}
        </div>
        {updater.update && releaseNotes(updater.update.body).length > 0 && (
          <ul className="update-notes">{releaseNotes(updater.update.body).map((n, i) => <li key={i}>{n}</li>)}</ul>
        )}
      </section>
      <section className="settings-group">
        <h2 className="settings-title">{tr("À propos")}</h2>
        <div className="update-settings">
          <div className="item-cell-text">
            <strong>Octopus</strong>
            <span className="muted small">{tr("Une interface pour Mole, et une boîte à outils pour ton Mac : nettoyage, apps, sécurité, SSH, réseau.")}</span>
          </div>
          <button className="button" onClick={() => useAbout.getState().show()}>{tr("À propos d'Octopus")}</button>
        </div>
      </section>
    </div>
  );
}
