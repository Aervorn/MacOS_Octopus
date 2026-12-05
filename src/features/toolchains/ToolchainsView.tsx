import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen, RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import * as fmt from "../../lib/format";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";

type Kind = "rust" | "ndk" | "archive" | "runtime";
type Item = {
  kind: Kind;
  id: string;
  name: string;
  detail: string | null;
  path: string | null;
  size: number | null;
  /** ISO 8601 : création (archives) ou dernière utilisation (runtimes). */
  date: string | null;
  keep: "default" | "newest" | null;
  removable: boolean;
};
type Failure = { id: string; message: string };

const GROUPS: { kind: Kind; title: string; hint: string; dateLabel?: string }[] = [
  { kind: "rust", title: "Toolchains Rust", hint: "Installées avec rustup. La toolchain par défaut reste ; une autre se réinstalle avec rustup toolchain install." },
  { kind: "ndk", title: "Android NDK", hint: "Versions installées par Android Studio. Un projet peut exiger une version précise (ndkVersion dans build.gradle). Les versions supprimées vont à la Corbeille." },
  { kind: "archive", title: "Archives Xcode", hint: "Chaque archive garde les dSYM qui permettent de lire les rapports de plantage de cette version. Les archives supprimées vont à la Corbeille.", dateLabel: "Créée" },
  { kind: "runtime", title: "Runtimes des simulateurs", hint: "Systèmes des simulateurs iOS, watchOS, tvOS et visionOS. Xcode les retélécharge au besoin (Réglages › Components).", dateLabel: "Dernière utilisation" },
];

const KEEP_LABEL = { default: "Par défaut", newest: "La plus récente" } as const;

const key = (item: Item) => `${item.kind}:${item.id}`;

/** « 12 mars 2025 » (les archives remontent souvent à plusieurs années). */
function day(iso: string | null, language: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(language === "en" ? "en-US" : "fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

/** Ce que Mole signale sans le supprimer : toolchains Rust, NDK, archives Xcode, runtimes. */
export function ToolchainsView() {
  const { tr, language } = useTr();
  const select = useApp((s) => s.select);
  const [items, setItems] = useState<Item[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<Item[]>("toolchains_list");
      setItems(list);
      // Une sélection qui n'existe plus ne doit pas rester cochée
      setSelected((s) => new Set([...s].filter((k) => list.some((i) => key(i) === k && i.removable))));
    } catch (e) {
      setError(String(e));
    }
    setLoading(false);
  };
  useEffect(() => { reload(); }, []);

  const chosen = useMemo(() => (items ?? []).filter((i) => selected.has(key(i))), [items, selected]);
  const chosenSize = chosen.reduce((sum, i) => sum + (i.size ?? 0), 0);
  // Place qu'on peut raisonnablement récupérer : ce qui n'est ni par défaut ni le plus récent
  const spare = (items ?? []).filter((i) => i.removable && !i.keep);
  const spareSize = spare.reduce((sum, i) => sum + (i.size ?? 0), 0);
  const totalSize = (items ?? []).reduce((sum, i) => sum + (i.size ?? 0), 0);

  const toggle = (item: Item) => {
    if (!item.removable) return;
    setSelected((s) => { const n = new Set(s); const k = key(item); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  };

  const remove = async () => {
    setConfirm(false);
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const failures = await invoke<Failure[]>("toolchains_remove", { targets: chosen.map((i) => ({ kind: i.kind, id: i.id })) });
      const done = chosen.length - failures.length;
      if (failures.length > 0) {
        setError(failures.map((f) => `${chosen.find((i) => i.id === f.id)?.name ?? f.id} : ${f.message}`).join("\n"));
      }
      if (done > 0) setMessage(done === 1 ? tr("1 élément supprimé.") : tr("{{0}} éléments supprimés.", done));
      setSelected(new Set());
      await reload();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };

  // Le message de confirmation dit où partent les éléments choisis
  const toTrash = chosen.some((i) => i.kind === "ndk" || i.kind === "archive");
  const forGood = chosen.some((i) => i.kind === "rust" || i.kind === "runtime");
  const confirmMessage = [
    forGood ? tr("Les toolchains Rust et les runtimes sont supprimés définitivement ; ils se réinstallent au besoin.") : null,
    toTrash ? tr("Les versions du NDK et les archives Xcode vont à la Corbeille : vide-la pour récupérer la place.") : null,
  ].filter(Boolean).join(" ");

  return (
    <div className="page">
      <div className="ring-cards">
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Éléments")}</span><strong>{items ? items.length : "—"}</strong></div></article>
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Taille totale")}</span><strong>{items ? fmt.bytes(totalSize) : "—"}</strong></div></article>
        <article className="ring-card"><div className="ring-card-text"><span className="ring-card-label">{tr("Anciennes versions")}</span><strong>{items ? fmt.bytes(spareSize) : "—"}</strong><span className="muted small">{tr("Ni par défaut, ni la plus récente")}</span></div></article>
      </div>
      <div className="toolbar">
        <span className="muted small">
          {tr("Les caches de développement (npm, Cargo, pip, Gradle…) se vident avec Nettoyer le disque, et les dossiers de build des projets avec Artefacts de projets.")}{" "}
          <button className="link-button small" onClick={() => select("clean")}>{tr("Nettoyer le disque")}</button>{" · "}
          <button className="link-button small" onClick={() => select("purge")}>{tr("Artefacts de projets")}</button>
        </span>
        <span className="grow" />
        {(loading || busy) && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" disabled={loading || busy} onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
        <button className="button danger-outline" disabled={chosen.length === 0 || busy} onClick={() => setConfirm(true)}>
          {chosen.length > 0 ? tr("Supprimer la sélection ({{0}})", fmt.bytes(chosenSize)) : tr("Supprimer la sélection")}
        </button>
      </div>
      {error && <ErrorBanner message={error} />}
      {message && <div className="notice">{message}</div>}
      {items && items.length === 0 && (
        <p className="muted">{tr("Aucune toolchain Rust, version du NDK, archive Xcode ni runtime de simulateur sur ce Mac.")}</p>
      )}
      {items === null && loading && <p className="muted small">{tr("Mesure des tailles…")}</p>}
      {GROUPS.map((group) => {
        const list = (items ?? []).filter((i) => i.kind === group.kind);
        if (list.length === 0) return null;
        const size = list.reduce((sum, i) => sum + (i.size ?? 0), 0);
        return (
          <section key={group.kind} className="settings-group">
            <div className="group-head">
              <h2 className="settings-title">{tr(group.title)}</h2>
              <span className="muted small">{list.length > 1 ? tr("{{0}} éléments, {{1}}", list.length, fmt.bytes(size)) : fmt.bytes(size)}</span>
            </div>
            <p className="muted small">{tr(group.hint)}</p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th /><th>{tr("Nom")}</th><th />
                    {group.dateLabel && <th>{tr(group.dateLabel)}</th>}
                    <th>{tr("Taille")}</th><th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((item) => (
                    <tr key={key(item)} onClick={() => toggle(item)}>
                      <td>
                        <input type="checkbox" checked={selected.has(key(item))} disabled={!item.removable} aria-label={item.name}
                               onChange={() => toggle(item)} onClick={(e) => e.stopPropagation()} />
                      </td>
                      <td>
                        <div className="item-cell-text">
                          <span className={item.kind === "rust" ? "mono" : ""}>{item.name}</span>
                          {item.detail && <span className="muted small mono">{item.detail}</span>}
                        </div>
                      </td>
                      <td>
                        {item.keep && <span className="tag tag-ok">{tr(KEEP_LABEL[item.keep])}</span>}
                        {!item.removable && !item.keep && <span className="tag">{tr("Fourni avec Xcode")}</span>}
                      </td>
                      {group.dateLabel && <td className="nowrap">{day(item.date, language)}</td>}
                      <td className="nowrap">{fmt.bytes(item.size)}</td>
                      <td>
                        {item.path && (
                          <button className="icon-button" title={tr("Afficher dans le Finder")} aria-label={tr("Afficher dans le Finder")}
                                  onClick={(e) => { e.stopPropagation(); revealItemInDir(item.path!).catch(() => {}); }}>
                            <FolderOpen size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <ConfirmDialog
        open={confirm}
        title={chosen.length === 1 ? tr("Supprimer {{0}} ?", chosen[0].name) : tr("Supprimer {{0}} éléments ({{1}}) ?", chosen.length, fmt.bytes(chosenSize))}
        message={confirmMessage}
        confirmLabel={tr("Supprimer")}
        onConfirm={remove}
        onCancel={() => setConfirm(false)}
      />
    </div>
  );
}
