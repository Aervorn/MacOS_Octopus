import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronRight, Download } from "lucide-react";
import { useTr } from "../../i18n";
import { moleUpdate, useApp, visibleCommands } from "../../app/store";
import { ipc, type Command } from "../../lib/ipc";
import { useSettings } from "../../lib/settings";
import * as fmt from "../../lib/format";
import { useSession } from "../../terminal/session";
import { SymbolIcon } from "../../ui/Icon";
import { ToolHeader } from "../../ui/ToolHeader";
import { defaults, hasDryRunDefault } from "../tool/CommandForm";
import { useVirusTotal } from "../virustotal/api";
import { SECTION_SUMMARY, TAGS, TOOL_DESCRIPTION, toolTags } from "./catalog";
import { usePageStatuses, useToolStatuses, type ToolStatus } from "./status";

type QuickAction = { label: string; run: () => void; disabled?: boolean };

/**
 * Page d'une section de la barre latérale : chaque outil avec sa description, ses pastilles,
 * son état en direct, sa dernière utilisation et, quand c'est utile, une action rapide.
 */
export function SectionView({ categoryId }: { categoryId: string }) {
  const { tr } = useTr();
  const { manifest, info, mole, latestMole, selection, select, refreshMole, refreshSecurity, securityLoading, inspectApp } = useApp();
  const { running, start } = useSession();
  const usage = useSettings((s) => s.toolUsage);
  const statuses = { ...useToolStatuses(), ...usePageStatuses(categoryId) };
  const list = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  // Sécurité : une app déposée part à l'Inspecteur, d'autres fichiers à VirusTotal
  useEffect(() => {
    if (categoryId !== "security") return;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over" || event.payload.type === "enter") setDragging(true);
      else if (event.payload.type === "leave") setDragging(false);
      else if (event.payload.type === "drop") {
        setDragging(false);
        const paths = event.payload.paths;
        if (paths.length === 1 && paths[0].endsWith(".app")) inspectApp(paths[0]);
        else if (paths.length > 0) { useVirusTotal.getState().add(paths); select("virustotal"); }
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, [categoryId, inspectApp, select]);

  if (!manifest) return null;
  const category = manifest.categories.find((c) => c.id === categoryId);
  if (!category) return null;
  const color = category.color ?? "gray";
  const commands = visibleCommands(manifest, info);
  const sections = manifest.categories.filter((c) => commands.some((cmd) => cmd.category === c.id));
  const shortcut = sections.findIndex((c) => c.id === categoryId) + 1;
  const tools = commands.filter((c) => c.category === categoryId && !c.hidden);
  const alerts = tools.filter((c) => statuses[c.id]?.alert).length;
  const moleReady = mole?.state === "installed";

  // Lancement dans le terminal, affiché sous la page
  const runMole = (command: Command, title: string, toggles: Record<string, boolean>, actionId: string | null = null) => {
    const base = defaults(command, false);
    const input = { ...base, toggles: { ...base.toggles, ...toggles } };
    start(title, selection, ipc.moleRun(command.id, input, actionId), command.category === "settings" ? refreshMole : undefined);
  };

  const quickAction = (command: Command): QuickAction | null => {
    const needsMole = !moleReady || running;
    switch (command.id) {
      case "security":
        return { label: securityLoading ? tr("Vérification…") : tr("Vérifier maintenant"), run: () => { refreshSecurity(); }, disabled: securityLoading };
      case "inspector":
        return { label: tr("Choisir une app…"), run: async () => {
          const chosen = await open({ multiple: false, directory: false, defaultPath: "/Applications", filters: [{ name: "Apps", extensions: ["app"] }] });
          if (typeof chosen === "string") inspectApp(chosen);
        } };
      case "virustotal":
        return { label: tr("Choisir des fichiers…"), run: async () => {
          const chosen = await open({ multiple: true, directory: false });
          const paths = Array.isArray(chosen) ? chosen : typeof chosen === "string" ? [chosen] : [];
          if (paths.length) { useVirusTotal.getState().add(paths); select("virustotal"); }
        } };
      case "update": {
        if (mole?.state === "missing") return { label: tr("Installer Mole"), run: () => start(tr("Installation de Mole"), selection, ipc.moleInstall(), refreshMole), disabled: running };
        return moleUpdate(mole, latestMole)
          ? { label: tr("Mettre à jour"), run: () => start(tr("Mise à jour de Mole"), selection, ipc.moleUpdate(), refreshMole), disabled: running }
          : null;
      }
      case "touchid": {
        const status = statuses.touchid;
        if (!status) return null;
        const on = status.level === "ok";
        return { label: on ? tr("Désactiver") : tr("Activer"), run: () => runMole(command, on ? "mo touchid disable" : "mo touchid enable", {}, on ? "disable" : "enable"), disabled: needsMole };
      }
      case "completion":
        return statuses.completion?.level === "muted"
          ? { label: tr("Installer"), run: () => runMole(command, "mo completion", { "--dry-run": false }), disabled: needsMole }
          : null;
    }
    // Commandes de Mole avec aperçu : le lancer d'ici, sans rien modifier
    if (command.argv.length > 0 && hasDryRunDefault(command)) {
      return { label: tr("Lancer l'aperçu"), run: () => runMole(command, `mo ${command.argv.join(" ")} --dry-run`, { "--dry-run": true }), disabled: needsMole };
    }
    return null;
  };

  // Flèches haut et bas : d'un outil à l'autre
  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>(".section-row-main") ?? []);
    const next = rows.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1);
    rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
  };

  const lastUsed = (id: string) => usage[id] ? tr("Ouvert {{0}}", fmt.relativeDay(new Date(usage[id]))) : tr("Pas encore ouvert");

  return (
    <div className={`page section-page ${dragging ? "dragging" : ""}`} style={{ "--ink": `var(--cat-${color}-ink)`, "--soft": `var(--cat-${color}-soft)` } as React.CSSProperties}>
      <ToolHeader symbol={category.symbol} color={color} title={tr(category.title)} subtitle={SECTION_SUMMARY[categoryId] ? tr(SECTION_SUMMARY[categoryId]) : null}
        trailing={
          <div className="section-header-side">
            {alerts > 0 && <span className="pill warn">{alerts > 1 ? tr("{{0}} points à revoir", alerts) : tr("1 point à revoir")}</span>}
            <span className="muted small">{tr("{{0}} outils", tools.length)}</span>
            {shortcut > 0 && shortcut < 10 && <kbd title={tr("Raccourci clavier")}>⌘{shortcut}</kbd>}
          </div>
        } />

      <div className="section-list" ref={list}>
        {tools.map((command) => {
          const status: ToolStatus | undefined = statuses[command.id];
          const action = quickAction(command);
          const open = () => select(command.id);
          return (
            <div key={command.id} className={`section-row ${status?.alert ? "attention" : ""}`} onClick={open}>
              <span className="section-row-icon"><SymbolIcon symbol={command.symbol} size={22} /></span>
              <button className="section-row-main" onClick={(e) => { e.stopPropagation(); open(); }} onKeyDown={onRowKey}>
                <span className="section-row-title">
                  <strong>{tr(command.title)}</strong>
                  {toolTags(command).map((t) => <span key={t} className={`tag tag-${TAGS[t].tone}`}>{tr(TAGS[t].label)}</span>)}
                </span>
                <span className="section-row-desc">{TOOL_DESCRIPTION[command.id] ? tr(TOOL_DESCRIPTION[command.id]) : command.subtitle ? tr(command.subtitle) : ""}</span>
              </button>
              <div className="section-row-status">
                {status ? <span className={`status-${status.level}`}>{status.text}</span> : <span className="muted">—</span>}
                <span className="muted small">{lastUsed(command.id)}</span>
              </div>
              {/* Colonne réservée même sans bouton : états et dates restent alignés d'une ligne à l'autre */}
              <div className="section-row-action">
                {action && <button className="button small" disabled={action.disabled} onClick={(e) => { e.stopPropagation(); action.run(); }}>{action.label}</button>}
              </div>
              <ChevronRight size={18} className="section-row-chevron" aria-hidden="true" />
            </div>
          );
        })}
      </div>

      {categoryId === "security" && (
        <div className="section-drop">
          <Download size={18} aria-hidden="true" />
          <span>{tr("Dépose un fichier n'importe où sur cette page : une app part à l'Inspecteur, d'autres fichiers à VirusTotal.")}</span>
        </div>
      )}
      <p className="muted small section-hint">{tr("Flèches haut et bas pour passer d'un outil à l'autre, Entrée pour l'ouvrir. ⌘0 ramène à l'accueil.")}</p>
    </div>
  );
}
