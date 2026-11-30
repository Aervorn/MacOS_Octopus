import { ChevronRight, House, Settings } from "lucide-react";
import { useTr } from "../i18n";
import { ipc } from "../lib/ipc";
import { useSession } from "../terminal/session";
import { useSettings } from "../lib/settings";
import { HOME, SETTINGS, moleUpdate, sectionSelection, useApp, visibleCommands } from "./store";
import { useSectionAlerts } from "../features/section/status";

/** Bornes de la largeur choisie à la souris (px). */
const MIN_WIDTH = 200;
const MAX_WIDTH = 420;

/** Bord droit de la barre latérale : glisser pour la redimensionner, double-clic pour la largeur automatique. */
function SidebarResizer() {
  const { tr } = useTr();
  const { sidebarWidth, setSidebarWidth } = useSettings();

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const sidebar = handle.parentElement!;
    const startX = e.clientX;
    const startWidth = sidebar.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing-sidebar");
    const move = (ev: PointerEvent) => {
      setSidebarWidth(Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + ev.clientX - startX))));
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.classList.remove("resizing-sidebar");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  return (
    <div className="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label={tr("Largeur de la barre latérale")}
         title={tr("Glisse pour redimensionner, double-clique pour la largeur automatique")}
         aria-valuenow={sidebarWidth ?? undefined} aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH}
         onPointerDown={onPointerDown} onDoubleClick={() => setSidebarWidth(null)} />
  );
}

/** Barre latérale : l'accueil, puis une section par catégorie du manifeste. */
export function Sidebar() {
  const { tr } = useTr();
  const { manifest, info, mole, selection, select } = useApp();
  const width = useSettings((s) => s.sidebarWidth);
  const alerts = useSectionAlerts();
  let sectionIndex = 0;

  return (
    <nav className={`sidebar ${width === null ? "auto" : ""}`} style={width === null ? undefined : { width }} aria-label={tr("Outils")}>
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
          sectionIndex += 1;
          const page = sectionSelection(category.id);
          return (
            <section key={category.id} className="nav-section" style={{ "--ink": `var(--cat-${color}-ink)`, "--soft": `var(--cat-${color}-soft)` } as React.CSSProperties}>
              <h2 className="nav-section-title">
                {/* Le titre ouvre la page de la section (⌘1, ⌘2…) */}
                <button className={`nav-section-link ${selection === page ? "selected" : ""}`} onClick={() => select(page)}
                  aria-current={selection === page ? "page" : undefined} title={sectionIndex < 10 ? `${tr(category.title)} · ⌘${sectionIndex}` : tr(category.title)}>
                  <span>{tr(category.title)}</span>
                  {alerts.has(category.id) && <span className="nav-section-dot" aria-label={tr("Un outil demande ton attention")} />}
                  <span className="nav-section-bar" />
                </button>
              </h2>
              {commands.filter((c) => !c.hidden).map((command) => (
                <button
                  key={command.id}
                  className={`nav-item ${selection === command.id ? "selected" : ""}`}
                  onClick={() => select(command.id)}
                  aria-current={selection === command.id ? "page" : undefined}
                  title={tr(command.title)}
                >
                  <span className="nav-chip"><ChevronRight size={12} strokeWidth={3} aria-hidden="true" /></span>
                  <span className="nav-label" data-label={tr(command.title)}>{tr(command.title)}</span>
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
      <SidebarResizer />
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
