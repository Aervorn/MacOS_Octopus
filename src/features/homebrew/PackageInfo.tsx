import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { ExternalLink, FolderOpen, Package as PackageIcon, Pin, Terminal, TriangleAlert } from "lucide-react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import { fileIcon, useIcons } from "../../lib/icons";
import { Sheet } from "../../ui/Sheet";
import type { Details, Package } from "./api";

/** Fiche d'un paquet : brew info mis en forme, avec dépendances, dépendants et taille. */
export function PackageInfo({ pkg, onClose, onTerminal }: { pkg: Package | null; onClose: () => void; onTerminal: (p: Package) => void }) {
  const { tr } = useTr();
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState<string | null>(null);
  const icons = useIcons(pkg?.appPath ? [fileIcon(pkg.appPath)] : [], 48);

  useEffect(() => {
    setDetails(null);
    setError(null);
    if (pkg) invoke<Details>("brew_info", { id: pkg.id }).then(setDetails).catch((e) => setError(String(e)));
  }, [pkg]);

  if (!pkg) return <Sheet open={false} title="" onClose={onClose}>{null}</Sheet>;
  const icon = pkg.appPath ? icons.get(fileIcon(pkg.appPath)) : null;
  const d = details;
  const upToDate = d && d.latest && d.installed.length > 0 && !d.outdated;

  const chips = (title: string, list: string[]) => list.length > 0 && (
    <div className="info-block"><h3>{title}</h3><div className="chips">{list.map((x) => <span key={x} className="chip mono">{x}</span>)}</div></div>
  );

  return (
    <Sheet open title={d?.title ?? pkg.name} onClose={onClose} actions={
      <>
        {(d?.homepage ?? pkg.homepage) && <button className="button" onClick={() => openUrl((d?.homepage ?? pkg.homepage)!)}><ExternalLink size={14} aria-hidden="true" />{tr("Ouvrir le site du projet")}</button>}
        {d?.location && <button className="button" onClick={() => revealItemInDir(d.location!)}><FolderOpen size={14} aria-hidden="true" />{tr("Afficher dans le Finder")}</button>}
        <button className="button" onClick={() => onTerminal(pkg)} title="brew info"><Terminal size={14} aria-hidden="true" />{tr("Dans le terminal")}</button>
      </>
    }>
      <div className="info-head">
        {icon ? <img src={icon} width={48} height={48} alt="" /> : <span className="info-icon"><PackageIcon size={26} /></span>}
        <div className="info-title">
          <span className="mono small muted">{pkg.name}{d?.tap ? ` · ${d.tap}` : ""}</span>
          <p>{d?.description ?? pkg.description ?? ""}</p>
          <div className="key-badges left">
            <span className="pill">{pkg.kind === "cask" ? tr("App (cask)") : tr("Formule")}</span>
            {d && (upToDate ? <span className="pill ok">{tr("À jour")}</span> : d.outdated ? <span className="pill warn">{tr("Mise à jour disponible")}</span> : null)}
            {pkg.pinned && <span className="pill"><Pin size={10} /> {tr("épinglé")}</span>}
            {pkg.autoUpdates && <span className="pill">{tr("se met à jour seule")}</span>}
            {!pkg.onRequest && <span className="pill">{tr("dépendance")}</span>}
          </div>
        </div>
      </div>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {!d && !error && <p className="loading"><span className="spinner dark" /> {tr("Lecture des informations…")}</p>}
      {d?.deprecated !== null && d?.deprecated !== undefined && (
        <div className="error-banner warn-banner"><TriangleAlert size={15} /><span><strong>{tr("Paquet obsolète")}</strong>{d.deprecated ? ` : ${d.deprecated}` : ""}</span></div>
      )}

      {d && (
        <>
          <div className="info-facts">
            <div><span>{tr("Installée")}</span><strong className="mono">{d.installed.join(", ") || "—"}</strong></div>
            <div><span>{tr("Dernière version")}</span><strong className="mono">{d.latest ?? "—"}</strong></div>
            <div><span>{tr("Taille sur le disque")}</span><strong>{d.size != null ? fmt.bytes(d.size) : "—"}</strong></div>
            <div><span>{tr("Installé le")}</span><strong>{pkg.installedOn ? fmt.dateTime(new Date(pkg.installedOn * 1000)) : "—"}</strong></div>
            {d.license && <div><span>{tr("Licence")}</span><strong>{d.license}</strong></div>}
            {d.location && <div className="wide"><span>{tr("Emplacement")}</span><strong className="mono small" title={d.location}>{d.location.replace(/^\/Users\/[^/]+/, "~")}</strong></div>}
          </div>
          {chips(tr("Apps installées"), d.apps)}
          {chips(tr("Dépendances"), d.dependencies)}
          {chips(tr("Dépendances de compilation"), d.buildDependencies)}
          {chips(tr("Utilisé par"), d.usedBy)}
          {chips(tr("Incompatible avec"), d.conflicts)}
          {d.caveats && <div className="info-block"><h3>{tr("Remarques de Homebrew")}</h3><pre className="code-view selectable">{d.caveats.trim()}</pre></div>}
        </>
      )}
    </Sheet>
  );
}
