import { ChevronRight, House, Settings } from "lucide-react";
import { useTr } from "../i18n";
import { ipc } from "../lib/ipc";
import { useSession } from "../terminal/session";
import { HOME, SETTINGS, moleUpdate, useApp, visibleCommands } from "./store";

/** Barre latérale : l'accueil, puis une section par catégorie du manifeste. */
export function Sidebar() {
  const { tr } = useTr();
  const { manifest, info, mole, selection, select } = useApp();

  return (
    <nav className="sidebar" aria-label={tr("Outils")}>
      <div className="titlebar" data-tauri-drag-region />
      <button className={`nav-home ${selection === HOME ? "selected" : ""}`} onClick={() => select(HOME)}>
        <span className="nav-home-chip"><House size={15} strokeWidth={2.2} aria-hidden="true" /></span>
        {tr("Accueil")}
      </button>

      <div className="nav-sections">
        {manifest?.categories.map((category) => {
          const commands = visibleCommands(manifest, info).filter((c) => c.category === category.id);
          if (commands.length === 0) return null;
          const color = category.color ?? "gray";
          return (
            <section key={category.id} className="nav-section" style={{ "--ink": `var(--cat-${color}-ink)`, "--soft": `var(--cat-${color}-soft)` } as React.CSSProperties}>
              <h2 className="nav-section-title"><span>{tr(category.title)}</span><span className="nav-section-bar" /></h2>
              {commands.map((command) => (
                <button
                  key={command.id}
                  className={`nav-item ${selection === command.id ? "selected" : ""}`}
                  onClick={() => select(command.id)}
                  aria-current={selection === command.id ? "page" : undefined}
                >
                  <span className="nav-chip"><ChevronRight size={12} strokeWidth={3} aria-hidden="true" /></span>
                  <span className="nav-label">{tr(command.title)}</span>
                </button>
              ))}
            </section>
          );
        })}
      </div>

      <footer className="nav-footer">
        <MoleStatus state={mole} />
        <button className={`nav-settings ${selection === SETTINGS ? "selected" : ""}`} onClick={() => select(SETTINGS)} aria-label={tr("Réglages")} title={tr("Réglages")}>
          <Settings size={16} aria-hidden="true" />
        </button>
      </footer>
    </nav>
  );
}

/** État de Mole, avec installation ou mise à jour (comme le pied de la barre latérale Swift). */
function MoleStatus({ state }: { state: ReturnType<typeof useApp.getState>["mole"] }) {
  const { tr } = useTr();
  const { latestMole, selection, refreshMole } = useApp();
  const { running, start } = useSession();
  const newer = moleUpdate(state, latestMole);

  if (state === null) return <span className="mole-status"><span className="dot" />{tr("Recherche de Mole…")}</span>;
  if (state.state === "missing") {
    return (
      <div className="mole-status-block">
        <span className="mole-status warn"><span className="dot" />{tr("Mole n'est pas installé")}</span>
        <button className="button small primary" disabled={running}
          onClick={() => start(tr("Installation de Mole"), selection, ipc.moleInstall(), refreshMole)}>
          {tr("Installer Mole")}
        </button>
      </div>
    );
  }
  return (
    <div className="mole-status-block">
      <span className="mole-status ok" title={tr(state.method === "homebrew" ? "Installé avec Homebrew" : "Installé avec le script officiel")}>
        <span className="dot" />{tr("Mole {{0}}", state.version ?? "?")}
      </span>
      {newer && (
        <button className="button small primary" disabled={running}
          onClick={() => start(tr("Mise à jour de Mole"), selection, ipc.moleUpdate(), refreshMole)}>
          {tr("Mettre à jour vers {{0}}", newer)}
        </button>
      )}
    </div>
  );
}
