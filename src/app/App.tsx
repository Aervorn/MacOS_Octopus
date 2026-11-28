import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { Sidebar } from "./Sidebar";
import { HOME, SETTINGS, useApp } from "./store";
import { HomeView } from "../features/home/HomeView";
import { SettingsView } from "../features/settings/SettingsView";
import { ToolView } from "../features/tool/ToolView";
import { TerminalDock } from "../terminal/TerminalDock";
import { useSession } from "../terminal/session";
import { UpdateBanner } from "./UpdateBanner";
import { AboutDialog, useAbout } from "./AboutDialog";

export function App() {
  const { selection, manifest, error, load } = useApp();
  const run = useSession((s) => s.run);
  useEffect(() => { load(); }, [load]);
  // Menu de l'app : « À propos d'Octopus » et « Réglages… » (⌘,)
  useEffect(() => {
    const unlisten = [
      listen("menu-about", () => useAbout.getState().show()),
      listen("menu-settings", () => useApp.getState().select(SETTINGS)),
    ];
    return () => { unlisten.forEach((p) => p.then((stop) => stop())); };
  }, []);

  const command = manifest?.commands.find((c) => c.id === selection);
  // Vue sans fiche de commande (accueil, réglages, outils natifs) qui a lancé une commande
  // (installation ou mise à jour de Mole) : le terminal s'affiche en bas, sous la vue.
  const hasOwnTerminal = command !== undefined && command.argv.length > 0;
  // (Une vue native avec mode terminal bascule d'elle-même sur son terminal quand elle lance une commande.)
  const showDockBelow = !hasOwnTerminal && run?.context === selection;

  return (
    <div className="app">
      <Sidebar />
      <main className="content">
        <div className="titlebar" data-tauri-drag-region />
        <div className={`content-card ${hasOwnTerminal ? "with-terminal" : ""}`}>
          <UpdateBanner />
          {error && <div className="error-banner" role="alert">{error}</div>}
          <div className="content-scroll">
            {selection === HOME && <HomeView />}
            {selection === SETTINGS && <SettingsView />}
            {command && <ToolView key={command.id} command={command} />}
          </div>
          {showDockBelow && <div className="dock-below"><TerminalDock context={selection} /></div>}
        </div>
      </main>
      <AboutDialog />
    </div>
  );
}
