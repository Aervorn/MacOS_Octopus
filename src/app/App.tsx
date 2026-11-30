import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { Sidebar } from "./Sidebar";
import { HOME, SETTINGS, sectionOf, sectionSelection, useApp, visibleCommands } from "./store";
import { SectionView } from "../features/section/SectionView";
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

  // ⌘0 : accueil ; ⌘1 à ⌘9 : pages des sections, dans l'ordre de la barre latérale.
  // Position de la touche (e.code), pas le caractère : en AZERTY, la touche « 1 » donne « & »
  // sans Maj, et e.key ne vaudrait jamais « 1 ».
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code)?.[1];
      if (!e.metaKey || e.altKey || e.ctrlKey || digit === undefined) return;
      const { manifest, info, select } = useApp.getState();
      if (digit === "0") { e.preventDefault(); select(HOME); return; }
      if (!manifest) return;
      const commands = visibleCommands(manifest, info);
      const sections = manifest.categories.filter((c) => commands.some((cmd) => cmd.category === c.id));
      const target = sections[Number(digit) - 1];
      if (target) { e.preventDefault(); select(sectionSelection(target.id)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
            {sectionOf(selection) && <SectionView key={selection} categoryId={sectionOf(selection)!} />}
            {command && <ToolView key={command.id} command={command} />}
          </div>
          {showDockBelow && <div className="dock-below"><TerminalDock context={selection} /></div>}
        </div>
      </main>
      <AboutDialog />
    </div>
  );
}
