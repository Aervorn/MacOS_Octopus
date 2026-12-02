import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderPlus, FolderSearch, X } from "lucide-react";
import { useTr } from "../../i18n";
import { ipc, type PurgePaths as Paths } from "../../lib/ipc";
import { useSession } from "../../terminal/session";
import { ErrorBanner } from "../../ui/Card";

/** « /Users/yohan/Developer » → « ~/Developer » pour l'affichage. */
function tilde(path: string) {
  return path.replace(/^\/Users\/[^/]+/, "~");
}

/** Artefacts de projets : dossiers racines que `mo purge` scanne (~/.config/mole/purge_paths). */
export function PurgePaths() {
  const { tr } = useTr();
  const running = useSession((s) => s.running);
  const [paths, setPaths] = useState<Paths | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { ipc.molePurgePathsGet().then(setPaths).catch((e) => setError(String(e))); }, []);

  const save = async (list: string[]) => {
    setError(null);
    try { setPaths(await ipc.molePurgePathsSet(list)); } catch (e) { setError(String(e)); }
  };
  const add = async () => {
    const chosen = await open({ directory: true, multiple: true, title: tr("Dossiers de tes projets") });
    const picked = Array.isArray(chosen) ? chosen : typeof chosen === "string" ? [chosen] : [];
    if (picked.length && paths) save([...paths.custom.map((f) => f.path), ...picked]);
  };

  if (!paths) return error ? <ErrorBanner message={error} /> : null;
  const custom = paths.custom.length > 0;
  const shown = custom ? paths.custom : paths.defaults;

  return (
    <section className="card purge-paths">
      <div className="toolbar">
        <h2 className="card-title with-icon grow"><FolderSearch size={14} aria-hidden="true" />{tr("Dossiers scannés")}</h2>
        {custom && <button className="button small" disabled={running} onClick={() => save([])}>{tr("Revenir aux dossiers habituels")}</button>}
        <button className="button small" disabled={running} onClick={add}><FolderPlus size={13} aria-hidden="true" />{tr("Ajouter un dossier…")}</button>
      </div>
      <p className="muted small">
        {custom
          ? tr("Mole ne cherche que dans ces dossiers, jusqu'à 6 niveaux de profondeur : node_modules, target, build, dist, .venv, .next…")
          : tr("Mole cherche dans ses dossiers habituels. Ajoute la racine de tes projets s'ils sont ailleurs : Mole ne scannera plus que tes dossiers.")}
      </p>
      <p className="muted small">
        {tr("Les artefacts modifiés il y a moins de 7 jours (« <7d », comme le target/ d'un projet Rust que tu compiles) restent décochés : coche-les à la main dans la liste de Mole. Avec « Confirmer sans interaction », ils sont ignorés.")}
      </p>
      {shown.length === 0
        ? <p className="muted small">{tr("Aucun dossier habituel de Mole n'existe sur ce Mac : ajoute la racine de tes projets.")}</p>
        : (
          <ul className="purge-path-list">
            {shown.map((f) => (
              <li key={f.path} className={f.exists ? "" : "dimmed"}>
                <button className="link-button mono small" disabled={!f.exists} onClick={() => revealItemInDir(f.path).catch(() => {})} title={tr("Afficher dans le Finder")}>{tilde(f.path)}</button>
                {!f.exists && <span className="small warn">{tr("introuvable")}</span>}
                {/* Retirer un dossier habituel fige la liste : Mole ne scanne plus que les autres */}
                <button className="icon-button" disabled={running || (custom && shown.length === 1)} aria-label={tr("Retirer {{0}}", tilde(f.path))}
                        title={custom && shown.length === 1 ? tr("Dernier dossier : « Revenir aux dossiers habituels » pour en changer") : tr("Ne plus scanner ce dossier")}
                        onClick={() => save(shown.filter((x) => x.path !== f.path).map((x) => x.path))}><X size={13} /></button>
              </li>
            ))}
          </ul>
        )}
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
    </section>
  );
}
