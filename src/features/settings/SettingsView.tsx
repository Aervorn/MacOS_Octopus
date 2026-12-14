import { useState } from "react";
import { useTr } from "../../i18n";
import { SETTINGS, moleUpdate, useApp } from "../../app/store";
import { ipc } from "../../lib/ipc";
import { useSession } from "../../terminal/session";
import { useSettings, type LanguageChoice, type ThemeChoice } from "../../lib/settings";
import { ToolHeader } from "../../ui/ToolHeader";
import { useUpdater } from "../../lib/updater";
import { releaseNotes } from "../../app/UpdateBanner";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useAbout } from "../../app/AboutDialog";
import { CircleCheck, CircleHelp, CircleAlert } from "lucide-react";
import { FULL_DISK_ACCESS_URL, usePermissions } from "../../lib/permissions";
import { MonitorSettings } from "./MonitorSettings";
import { DryRunSettings } from "./DryRunSettings";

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

/** Version de Mole : verte si à jour, orange si une version plus récente est publiée. */
function MoleUpdateRow() {
  const { tr } = useTr();
  const mole = useApp((s) => s.mole);
  const latest = useApp((s) => s.latestMole);
  const refreshMole = useApp((s) => s.refreshMole);
  const refreshLatestMole = useApp((s) => s.refreshLatestMole);
  const [checking, setChecking] = useState(false);
  const { running, start } = useSession();
  const newer = moleUpdate(mole, latest);

  if (mole === null) return null;
  if (mole.state === "missing") {
    return (
      <div className="update-settings">
        <span className="update-app">Mole</span>
        <div className="item-cell-text">
          <strong className="warn">{tr("Mole n'est pas installé")}</strong>
          <span className="muted small">{tr("Le nettoyage, l'état du Mac et les commandes de Mole en ont besoin. L'installation officielle se fait dans le terminal.")}</span>
        </div>
        <button className="button primary" disabled={running} onClick={() => start(tr("Installation de Mole"), SETTINGS, ipc.moleInstall(), refreshMole)}>{tr("Installer Mole")}</button>
      </div>
    );
  }
  const how = tr(mole.method === "homebrew" ? "Installé avec Homebrew" : "Installé avec le script officiel");
  return (
    <div className="update-settings">
      <span className="update-app">Mole</span>
      <div className="item-cell-text">
        <strong className={newer ? "warn" : latest ? "ok-text" : ""}>{tr("Version {{0}}", mole.version ?? "?")}</strong>
        <span className="muted small">
          {newer ? tr("Mole {{0}} est disponible", newer) : latest ? tr("À jour") : tr("Dernière version inconnue (GitHub injoignable)")}
          {" · "}{how}
          {!latest && (
            <>{" · "}<button className="link-button small" disabled={checking}
              onClick={async () => { setChecking(true); await refreshLatestMole(); setChecking(false); }}>{checking ? tr("Vérification…") : tr("Réessayer")}</button></>
          )}
        </span>
      </div>
      {newer && (
        <button className="button primary" disabled={running} onClick={() => start(tr("Mise à jour de Mole"), SETTINGS, ipc.moleUpdate(), refreshMole)}>{tr("Mettre à jour")}</button>
      )}
      {/* Mole liste ce qu'il retire et demande confirmation dans le terminal (Entrée / Échap) */}
      <button className="link-button small subtle" disabled={running} title={tr("Mole liste ce qu'il va retirer et te demande de confirmer dans le terminal. Ses journaux (~/Library/Logs/mole) sont conservés.")}
        onClick={() => start(tr("Désinstallation de Mole"), SETTINGS, ipc.moleRun("remove", { toggles: { "--dry-run": false }, values: {}, positional: "" }, null), refreshMole)}>
        {tr("Désinstaller Mole…")}
      </button>
    </div>
  );
}

export function SettingsView() {
  const { tr, language: uiLanguage } = useTr();
  const { theme, language, setTheme, setLanguage } = useSettings();
  const info = useApp((s) => s.info);
  const updater = useUpdater();
  const { fullDiskAccess, appPath } = usePermissions();

  return (
    <div className="page settings-page">
      <ToolHeader symbol="gearshape" color="gray" title={tr("Réglages")} subtitle={info ? tr("Version {{0}}", info.version) : null} />
      <div className="settings-top">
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
      </div>
      <div className="settings-columns">
        <div className="settings-column">
          <MonitorSettings />
        </div>
        <div className="settings-column">
          <DryRunSettings />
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
              <span className="update-app">Octopus</span>
              <div className="item-cell-text">
                <strong className={updater.update ? "warn" : updater.lastCheck ? "ok-text" : ""}>{info ? tr("Version {{0}}", info.version) : "—"}</strong>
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
            {releaseNotes(updater.update, uiLanguage).length > 0 && (
              <ul className="update-notes">{releaseNotes(updater.update, uiLanguage).map((n, i) => <li key={i}>{n}</li>)}</ul>
            )}
            <MoleUpdateRow />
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
      </div>
    </div>
  );
}
