import { useEffect, useRef } from "react";
import { create } from "zustand";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CodeXml, Hammer } from "lucide-react";
import { useTr } from "../i18n";
import { useApp } from "./store";
import icon from "../../src-tauri/icons/128x128@2x.png";

const MOLE_REPOSITORY = "https://github.com/tw93/Mole";
const OCTOPUS_REPOSITORY = "https://github.com/Aervorn/MacOS_Octopus";

/** Ouverte par le menu « À propos d'Octopus » ou par les réglages. */
export const useAbout = create<{ open: boolean; show: () => void; hide: () => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/** Fenêtre « À propos », reprise de celle de la version Swift. */
export function AboutDialog() {
  const { tr } = useTr();
  const { open, hide } = useAbout();
  const info = useApp((s) => s.info);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const link = (url: string, label: string) => (
    <button type="button" className="link-button" onClick={() => openUrl(url).catch(() => {})}>{label}</button>
  );

  return (
    <dialog
      ref={ref}
      className="dialog about"
      onCancel={(e) => { e.preventDefault(); hide(); }}
      // Un clic sur le fond (hors du contenu) ferme la fenêtre
      onMouseDown={(e) => { if (e.target === e.currentTarget) hide(); }}
    >
      {open && (
        <div className="about-content">
          <img src={icon} alt="" className="about-icon" draggable={false} />
          <h2>Octopus</h2>
          <p className="about-version">
            {info ? (info.build ? tr("Version {{0}} ({{1}})", info.version, info.build) : tr("Version {{0}}", info.version)) : "—"}
          </p>
          <p className="about-tagline">{tr("Une interface pour Mole, et une boîte à outils pour ton Mac : nettoyage, apps, sécurité, SSH, réseau.")}</p>

          <div className="about-mole">
            <div className="about-mole-title"><Hammer size={15} /><strong>{tr("Propulsé par Mole")}</strong></div>
            <p>{tr("Outil de nettoyage et d'entretien en ligne de commande, par tw93 (GPL-3.0).")}</p>
            {link(MOLE_REPOSITORY, tr("Mole sur GitHub"))}
          </div>

          <hr />
          <p className="about-small">{tr("Créé par Aervorn, avec l'aide de Claude.")}</p>
          <p className="about-small">{tr("Construit avec Tauri (MIT / Apache-2.0) · Terminal : xterm.js (MIT)")}</p>
          <p className="about-small">{tr("Vérifications de sécurité inspirées de SilentKnight (Howard Oakley).")}</p>
          <p className="about-small">{tr("Octopus n'est affilié ni à Mole ni à ses auteurs : il pilote l'outil en ligne de commande Mole installé sur ton Mac.")}</p>
          <p className="about-source"><CodeXml size={14} />{link(OCTOPUS_REPOSITORY, tr("Code source d'Octopus sur GitHub"))}</p>

          <div className="dialog-buttons about-buttons">
            <button type="button" className="button" onClick={hide} autoFocus>{tr("Fermer")}</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
