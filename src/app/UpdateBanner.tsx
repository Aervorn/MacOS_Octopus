import { ArrowUpCircle, X } from "lucide-react";
import type { Update } from "@tauri-apps/plugin-updater";
import { useTr, type Language } from "../i18n";
import { useUpdater } from "../lib/updater";

/**
 * Notes de version dans la langue de l'interface, en texte simple : une puce par ligne « - ».
 * latest.json donne `notes` (README.md, anglais) et `notes_fr` (README.fr.md) ; les versions
 * publiées sans `notes_fr` gardent les notes anglaises.
 */
export function releaseNotes(update: Update | null, language: Language): string[] {
  const french = update?.rawJson?.notes_fr;
  const body = language === "fr" && typeof french === "string" && french.trim() ? french : update?.body;
  return (body ?? "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
}

/** Bandeau en haut de la fenêtre quand une nouvelle version est disponible. */
export function UpdateBanner() {
  const { tr, language } = useTr();
  const { update, progress, error, dismissed, install, dismiss } = useUpdater();
  if (!update || dismissed) return null;
  const notes = releaseNotes(update, language);

  return (
    <div className="update-banner" role="status">
      <ArrowUpCircle size={20} aria-hidden="true" />
      <div className="update-text">
        <strong>{tr("Octopus {{0}} est disponible", update.version)}</strong>
        {notes.length > 0 && (
          <details>
            <summary className="small">{tr("Nouveautés")}</summary>
            <ul className="small">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </details>
        )}
        {error && <span className="small danger-text">{error}</span>}
      </div>
      {progress !== null ? (
        <span className="update-progress"><span style={{ width: `${Math.round(progress * 100)}%` }} /></span>
      ) : (
        <>
          <button className="button primary small" onClick={install}>{tr("Installer et relancer")}</button>
          <button className="icon-button" onClick={dismiss} title={tr("Plus tard")} aria-label={tr("Plus tard")}><X size={15} /></button>
        </>
      )}
    </div>
  );
}
