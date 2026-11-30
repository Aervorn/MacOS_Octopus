import { ChevronRight } from "lucide-react";
import { useTr } from "../../i18n";
import { sectionSelection, useApp, visibleCommands } from "../../app/store";
import { SymbolIcon } from "../../ui/Icon";
import { useSectionAlerts } from "./status";
import { SECTION_SUMMARY } from "./catalog";

/** Accueil : une carte par section, à sa couleur, qui ouvre la page de la section. */
export function SectionCards() {
  const { tr } = useTr();
  const { manifest, info, select } = useApp();
  const alerts = useSectionAlerts();
  if (!manifest) return null;
  const commands = visibleCommands(manifest, info);
  const sections = manifest.categories
    .map((category) => ({ category, tools: commands.filter((c) => c.category === category.id) }))
    .filter((s) => s.tools.length > 0);

  return (
    <section className="section-cards-block" aria-label={tr("Sections")}>
      <h2 className="section-cards-title">{tr("Sections")}</h2>
      <div className="section-cards">
        {sections.map(({ category, tools }, index) => {
          const color = category.color ?? "gray";
          return (
            <button key={category.id} className="section-card" onClick={() => select(sectionSelection(category.id))}
              style={{ "--ink": `var(--cat-${color}-ink)`, "--soft": `var(--cat-${color}-soft)` } as React.CSSProperties}>
              <span className="section-card-head">
                <span className="section-card-icon"><SymbolIcon symbol={category.symbol} size={20} strokeWidth={2.2} /></span>
                <strong>{tr(category.title)}</strong>
                {alerts.has(category.id) && <span className="nav-section-dot" aria-label={tr("Un outil demande ton attention")} />}
                <span className="grow" />
                {index < 9 && <kbd>⌘{index + 1}</kbd>}
              </span>
              {SECTION_SUMMARY[category.id] && <span className="section-card-text">{tr(SECTION_SUMMARY[category.id])}</span>}
              <span className="section-card-tools">
                {tools.map((t) => <span key={t.id}>{tr(t.title)}</span>)}
              </span>
              <span className="section-card-foot">
                {tools.length > 1 ? tr("{{0}} outils", tools.length) : tr("1 outil")}
                <ChevronRight size={16} aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
