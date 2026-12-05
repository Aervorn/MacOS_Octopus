import { useEffect, useState, type ComponentType } from "react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import type { Command } from "../../lib/ipc";
import { TerminalDock } from "../../terminal/TerminalDock";
import { ToolHeader } from "../../ui/ToolHeader";
import { useSession } from "../../terminal/session";
import { CommandForm } from "./CommandForm";
import { PurgePaths } from "./PurgePaths";
import { IntegrationStatus } from "./IntegrationStatus";
import { StatusView } from "../status/StatusView";
import { HistoryView } from "../history/HistoryView";
import { DiskView } from "../disk/DiskView";
import { SecurityView } from "../security/SecurityView";
import { InspectorView } from "../inspector/InspectorView";
import { NetworkView } from "../network/NetworkView";
import { PortsView } from "../ports/PortsView";
import { SnapshotsView } from "../snapshots/SnapshotsView";
import { ToolchainsView } from "../toolchains/ToolchainsView";
import { LaunchItemsView } from "../startup/LaunchItemsView";
import { DefaultAppsView } from "../defaultapps/DefaultAppsView";
import { TweaksView } from "../tweaks/TweaksView";
import { SSHView } from "../ssh/SSHView";
import { HomebrewView } from "../homebrew/HomebrewView";
import { VirusTotalView } from "../virustotal/VirusTotalView";

/** Vues natives déjà portées. */
const NATIVE_VIEWS: Record<string, ComponentType> = {
  status: StatusView, history: HistoryView, analyze: DiskView,
  security: SecurityView, inspector: InspectorView, network: NetworkView, ports: PortsView, snapshots: SnapshotsView, toolchains: ToolchainsView,
  startup: LaunchItemsView, defaultApps: DefaultAppsView, tweaks: TweaksView, ssh: SSHView, homebrew: HomebrewView,
  virustotal: VirusTotalView,
};

/** Étape du plan de migration où arrive chaque vue native. */
const NATIVE_STEP: Record<string, number> = {
  status: 3, history: 3, analyze: 4,
  security: 5, inspector: 5, network: 5, ports: 5, snapshots: 5,
  startup: 6, defaultApps: 6, tweaks: 6,
  ssh: 7, homebrew: 8,
};

/**
 * Page d'un outil. Commande Mole : fiche + terminal. Vue native (Sécurité, SSH…) : en construction.
 * Les vues natives de commandes Mole (état, analyse, historique) passent par le terminal en attendant.
 */
export function ToolView({ command }: { command: Command }) {
  const { tr } = useTr();
  const manifest = useApp((s) => s.manifest);
  const run = useSession((s) => s.run);
  const category = manifest?.categories.find((c) => c.id === command.category);
  const Native = command.nativeView ? NATIVE_VIEWS[command.nativeView] : undefined;
  const [showTerminal, setShowTerminal] = useState(false);

  // Une commande lancée depuis cet outil doit être visible : on bascule sur le terminal
  useEffect(() => {
    // Une vue native sans commande Mole (Sécurité, SSH…) garde sa vue : App affiche le terminal dessous
    if (run?.context === command.id && command.argv.length > 0) setShowTerminal(true);
  }, [run, command.id, command.argv.length]);

  const toggle = Native && command.argv.length > 0 ? (
    <div className="segmented" role="radiogroup" aria-label={tr("Affichage")}>
      <button role="radio" aria-checked={!showTerminal} className={!showTerminal ? "selected" : ""} onClick={() => setShowTerminal(false)}>{tr("Vue")}</button>
      <button role="radio" aria-checked={showTerminal} className={showTerminal ? "selected" : ""} onClick={() => setShowTerminal(true)}>{tr("Terminal")}</button>
    </div>
  ) : undefined;
  const header = (
    <ToolHeader symbol={command.symbol} color={category?.color ?? "gray"} title={tr(command.title)}
      subtitle={command.subtitle ? tr(command.subtitle) : null} trailing={toggle} />
  );

  if (Native && !showTerminal) {
    return (
      <div className="native-layout">
        <div className="page native-header">{header}</div>
        <Native />
      </div>
    );
  }

  if (command.argv.length > 0) {
    return (
      <div className="tool-layout">
        <div className="page tool-top">
          {header}
          {command.nativeView && !Native && (
            <div className="notice">{tr("La vue graphique arrive à l'étape {{0}} ; en attendant, la commande s'ouvre dans le terminal.", NATIVE_STEP[command.nativeView] ?? 3)}</div>
          )}
          {command.id === "purge" && <PurgePaths />}
          {(command.id === "touchid" || command.id === "completion") && <IntegrationStatus commandId={command.id} />}
          <CommandForm command={command} />
        </div>
        <TerminalDock context={command.id} />
      </div>
    );
  }

  const step = command.nativeView ? NATIVE_STEP[command.nativeView] ?? 2 : 2;
  return (
    <div className="page">
      {header}
      <div className="notice">{tr("En construction : cet outil arrive à l'étape {{0}} de la migration.", step)}</div>
    </div>
  );
}
