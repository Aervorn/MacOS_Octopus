import { useTr } from "../../i18n";
import { useApp, visibleCommands } from "../../app/store";
import { useSettings } from "../../lib/settings";
import { shellJoin } from "../../lib/shell";
import { hasDryRunDefault } from "../tool/CommandForm";

/** Réglages : aperçu (--dry-run) coché ou non par défaut, outil par outil. */
export function DryRunSettings() {
  const { tr } = useTr();
  const manifest = useApp((s) => s.manifest);
  const info = useApp((s) => s.info);
  const { dryRunOff, setDryRunOff } = useSettings();

  if (!manifest) return null;
  const commands = visibleCommands(manifest, info).filter(hasDryRunDefault);
  if (commands.length === 0) return null;

  return (
    <section className="settings-group">
      <h2 className="settings-title">{tr("Aperçu des commandes Mole")}</h2>
      <p className="muted small">{tr("L'aperçu (--dry-run) montre ce que Mole ferait sans rien modifier. Décoche-le pour les outils que tu lances souvent pour de vrai : la case reste modifiable dans l'outil, et Octopus te demande toujours de confirmer avant de modifier ton Mac.")}</p>
      <div className="card tweak-card monitor-card">
        {commands.map((c) => {
          const on = !dryRunOff.includes(c.id);
          return (
            <div key={c.id} className="tweak-row">
              <div className="tweak-text">
                <span>{tr(c.title)}</span>
                <span className="muted small mono">{"mo " + shellJoin(c.argv)}</span>
              </div>
              <div className="tweak-control">
                <span className="muted small">{on ? tr("Aperçu d'abord") : tr("Pour de vrai")}</span>
                <input type="checkbox" className="switch" checked={on} onChange={(e) => setDryRunOff(c.id, !e.target.checked)} aria-label={tr("Aperçu par défaut : {{0}}", tr(c.title))} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
