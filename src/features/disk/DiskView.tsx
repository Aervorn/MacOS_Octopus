import { useEffect, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ChevronLeft, FolderOpen, HardDrive, House, Lock, RefreshCw, X } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { useSettings } from "../../lib/settings";
import * as fmt from "../../lib/format";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { diskApi, colorOf, type ListItem, type Lists, type ScanProgress, type ScanSummary, type TreeNode } from "./api";
import { Sunburst } from "./Sunburst";
import { Treemap } from "./Treemap";

type Crumb = { id: string; name: string };

/**
 * Explorateur de disque (maquette « Fusion ») : analyse complète par le scanner Rust,
 * anneaux ou rectangles, panneau de détails, mise à la Corbeille.
 */
export function DiskView() {
  const { tr } = useTr();
  const select = useApp((s) => s.select);
  const recentScans = useSettings((s) => s.recentScans);
  const addRecentScan = useSettings((s) => s.addRecentScan);
  const removeRecentScan = useSettings((s) => s.removeRecentScan);
  const [scan, setScan] = useState<ScanSummary | null>(null);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scanning, setScanning] = useState<string | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [lists, setLists] = useState<Lists | null>(null);
  const [trail, setTrail] = useState<Crumb[]>([]);
  const [selected, setSelected] = useState<TreeNode | null>(null);
  const [hovered, setHovered] = useState<TreeNode | null>(null);
  const [mode, setMode] = useState<"rings" | "rects">("rings");
  const [error, setError] = useState<string | null>(null);
  const [trashing, setTrashing] = useState<TreeNode | null>(null);

  // Une analyse en cours s'arrête si on quitte l'outil
  useEffect(() => () => { diskApi.cancel(); }, []);

  const groupName = (n: TreeNode) => (n.group === "files" ? tr("Fichiers") : n.group === "other" ? tr("Autres") : n.name);
  const label = (n: TreeNode) => groupName(n);

  const load = async (scanId: number, nodeId: string) => {
    const [t, l] = await Promise.all([diskApi.tree(scanId, nodeId), diskApi.lists(scanId, nodeId)]);
    setTree(t);
    setLists(l);
    setSelected(null);
    setHovered(null);
  };

  const start = async (path: string | null) => {
    setError(null);
    setScanning(path ?? "~");
    setProgress(null);
    try {
      const summary = await diskApi.scan(path, setProgress);
      setScan(summary);
      setTrail([{ id: "", name: summary.rootPath === "/" ? tr("Tout le Mac") : summary.rootPath.split("/").pop() || summary.rootPath }]);
      await load(summary.id, "");
      // Le dossier personnel et le Mac entier ont déjà leur bouton
      const home = (await homeDir()).replace(/\/$/, "");
      if (summary.rootPath !== "/" && summary.rootPath !== home) addRecentScan(summary.rootPath);
    } catch (e) {
      setError(String(e));
    }
    setScanning(null);
  };

  const chooseFolder = async () => {
    const chosen = await open({ directory: true, multiple: false });
    if (typeof chosen === "string") start(chosen);
  };

  const openNode = async (node: TreeNode) => {
    if (!scan || !node.isDir || node.group) return;
    await load(scan.id, node.id);
    setTrail((t) => [...t, { id: node.id, name: node.name }]);
  };
  const goTo = async (index: number) => {
    if (!scan) return;
    const crumb = trail[index];
    await load(scan.id, crumb.id);
    setTrail((t) => t.slice(0, index + 1));
  };

  const confirmTrash = async () => {
    if (!scan || !trashing) return;
    const node = trashing;
    setTrashing(null);
    try {
      await diskApi.trash(scan.id, node.id);
      await load(scan.id, trail[trail.length - 1].id);
    } catch (e) {
      setError(tr("Impossible de mettre « {{0}} » à la Corbeille : {{1}}", node.name, String(e)));
    }
  };

  // ---- Écran de départ et analyse en cours ----
  if (!tree) {
    return (
      <div className="page disk-start">
        {error && <ErrorBanner message={error} />}
        {scanning ? (
          <div className="scan-progress">
            <div className="spinner big dark" aria-hidden="true" />
            <h2>{tr("Analyse en cours…")}</h2>
            <p className="big-value">{fmt.bytes(progress?.bytes ?? 0)}</p>
            <p className="muted">{tr("{{0}} fichiers", fmt.integer(progress?.files ?? 0))}</p>
            <p className="muted mono current-path">{progress?.current}</p>
            <button className="button" onClick={() => diskApi.cancel()}>{tr("Annuler")}</button>
          </div>
        ) : (
          <div className="scan-choices">
            <h2>{tr("Où part l'espace disque ?")}</h2>
            <p className="muted">{tr("Choisis ce qu'Octopus doit analyser. Tout le Mac peut prendre quelques minutes.")}</p>
            <div className="form-buttons center">
              <button className="button primary" onClick={() => start("~")}><House size={15} aria-hidden="true" />{tr("Mon dossier personnel")}</button>
              <button className="button" onClick={chooseFolder}><FolderOpen size={15} aria-hidden="true" />{tr("Choisir un dossier…")}</button>
              <button className="button" onClick={() => start("/")}><HardDrive size={15} aria-hidden="true" />{tr("Tout le Mac")}</button>
            </div>
            {recentScans.length > 0 && (
              <div className="recent-scans">
                <span className="muted small">{tr("Dossiers récents")}</span>
                <ul>
                  {recentScans.map((path) => (
                    <li key={path}>
                      <button className="button recent-scan" onClick={() => start(path)} title={path}>
                        <FolderOpen size={15} aria-hidden="true" />
                        <strong>{path.split("/").pop() || path}</strong>
                        <span className="muted small mono">{parentOf(path)}</span>
                      </button>
                      <button className="icon-button bordered" onClick={() => removeRecentScan(path)} title={tr("Retirer de la liste")} aria-label={tr("Retirer de la liste")}><X size={14} aria-hidden="true" /></button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const current = trail[trail.length - 1];
  const share = (n: TreeNode) => (tree.size > 0 ? Math.round((n.size / tree.size) * 100) : 0);

  return (
    <div className="page disk">
      {error && <ErrorBanner message={error} />}
      <div className="toolbar">
        <button className="icon-button bordered" onClick={() => goTo(trail.length - 2)} disabled={trail.length < 2} aria-label={tr("Retour")} title={tr("Retour")}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <nav className="crumbs" aria-label={tr("Fil d'Ariane")}>
          {trail.map((c, i) => (
            <span key={c.id + i}>
              {i > 0 && <span className="crumb-sep" aria-hidden="true">/</span>}
              {i < trail.length - 1 ? <button className="link-button" onClick={() => goTo(i)}>{c.name}</button> : <strong>{c.name}</strong>}
            </span>
          ))}
        </nav>
        <span className="muted">{fmt.bytes(tree.size)} · {tr("{{0}} fichiers", fmt.integer(tree.files))}</span>
        <div className="segmented" role="radiogroup" aria-label={tr("Vue")}>
          <button role="radio" aria-checked={mode === "rings"} className={mode === "rings" ? "selected" : ""} onClick={() => setMode("rings")}>{tr("Anneaux")}</button>
          <button role="radio" aria-checked={mode === "rects"} className={mode === "rects" ? "selected" : ""} onClick={() => setMode("rects")}>{tr("Rectangles")}</button>
        </div>
        <button className="button" onClick={() => { setTree(null); start(scan?.rootPath ?? "~"); }}><RefreshCw size={14} aria-hidden="true" />{tr("Rescanner")}</button>
      </div>
      {tree.partial && (
        <p className="muted small with-icon"><Lock size={13} aria-hidden="true" />{tr("Analyse partielle : certains dossiers protégés n'ont pas pu être lus.")}</p>
      )}

      <div className="disk-body">
        <section className="disk-viz" aria-label={tr("Visualisation")}>
          {mode === "rings" ? (
            <Sunburst node={tree} selectedId={selected?.id ?? null} hoveredId={hovered?.id ?? null}
              onHover={setHovered} onSelect={setSelected} onOpen={openNode}
              onUp={trail.length > 1 ? () => goTo(trail.length - 2) : null}
              centerLabel={current.name} upLabel={tr("Dossier parent")} />
          ) : (
            <Treemap node={tree} selectedId={selected?.id ?? null} onSelect={setSelected} onOpen={openNode} groupName={groupName} />
          )}
          <div className="legend">
            {tree.children.map((child, i) => (
              <button key={child.id} className="legend-item" onClick={() => setSelected(child)} onDoubleClick={() => openNode(child)}>
                <i style={{ background: colorOf(child, i) }} />{label(child)}<span className="muted">{fmt.bytes(child.size)}</span>
              </button>
            ))}
          </div>
        </section>

        <aside className="disk-panel" aria-label={tr("Détails")}>
          <article className="card">
            <span className="card-title">{tr("Sélection")}</span>
            {selected ? (
              <>
                <strong className="selection-name">{label(selected)}</strong>
                <span className="muted">
                  {[fmt.bytes(selected.size), tr("{{0}} % du dossier", share(selected)), tr("{{0}} fichiers", fmt.integer(selected.files))].join(" · ")}
                </span>
                {selected.mtime > 0 && <span className="muted small">{tr("Modifié le {{0}}", fmt.dateTime(new Date(selected.mtime * 1000)))}</span>}
                {selected.partial && <span className="muted small with-icon"><Lock size={12} aria-hidden="true" />{tr("Analyse partielle : une partie du contenu est protégée")}</span>}
                <div className="form-buttons">
                  {selected.isDir && !selected.group && <button className="button primary small" onClick={() => openNode(selected)}>{tr("Ouvrir")}</button>}
                  <button className="button small" onClick={() => revealItemInDir(selected.path).catch(() => {})}>{tr("Finder")}</button>
                  {!selected.group && <button className="button small danger-outline" onClick={() => setTrashing(selected)}>{tr("Corbeille…")}</button>}
                </div>
              </>
            ) : (
              <span className="muted">{tr("Clique sur un élément pour le détailler, double-clique pour l'ouvrir.")}</span>
            )}
          </article>

          {lists && lists.artifactsSize > 0 && (
            <div className="artifact-banner">
              <strong>{tr("{{0}} d'artefacts de build", fmt.bytes(lists.artifactsSize))}</strong>
              <span>{lists.artifacts.slice(0, 3).map((a) => a.name).filter((v, i, all) => all.indexOf(v) === i).join(", ")}… <button className="link-button" onClick={() => select("purge")}>{tr("Artefacts de projets")}</button></span>
            </div>
          )}

          <ItemList title={tr("Gros fichiers")} items={lists?.largest ?? []} empty={tr("Aucun fichier de plus de 50 Mo")} detail={(i) => parentOf(i.path)} />
          <ItemList title={tr("Vieux et gros")} items={lists?.old ?? []} empty={tr("Rien de plus d'1 Go inchangé depuis un an")}
            detail={(i) => tr("modifié le {{0}}", new Date(i.mtime * 1000).toLocaleDateString())} />
        </aside>
      </div>

      <ConfirmDialog
        open={trashing !== null}
        title={tr("Mettre « {{0}} » à la Corbeille ?", trashing?.name ?? "")}
        message={tr("{{0}} iront dans la Corbeille : tu pourras les récupérer tant qu'elle n'est pas vidée.", fmt.bytes(trashing?.size))}
        confirmLabel={tr("Mettre à la Corbeille")}
        onConfirm={confirmTrash}
        onCancel={() => setTrashing(null)}
      />
    </div>
  );
}

function parentOf(path: string) {
  const parent = path.slice(0, path.lastIndexOf("/"));
  const home = parent.match(/^\/Users\/[^/]+/)?.[0];
  return home ? "~" + parent.slice(home.length) : parent;
}

function ItemList({ title, items, empty, detail }: { title: string; items: ListItem[]; empty: string; detail: (i: ListItem) => string }) {
  return (
    <article className="card">
      <span className="card-title">{title}</span>
      {items.length === 0 && <span className="muted small">{empty}</span>}
      {items.map((item) => (
        <button key={item.id} className="list-item" onClick={() => revealItemInDir(item.path).catch(() => {})} title={item.path}>
          <span className="list-item-text"><span className="name">{item.name}</span><span className="muted small path">{"\u200E" + detail(item) + "\u200E"}</span></span>
          <strong>{fmt.bytes(item.size)}</strong>
        </button>
      ))}
    </article>
  );
}
