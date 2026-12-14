// Préférences de l'interface, gardées dans le stockage local de la fenêtre.
// (Passeront par tauri-plugin-store avec la migration des préférences Swift, étape 9.)

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import i18next, { systemLanguage } from "../i18n";
import { ipc } from "./ipc";

export type ThemeChoice = "systeme" | "clair" | "noir" | "abyssal";
export type LanguageChoice = "systeme" | "fr" | "en";

type Settings = {
  theme: ThemeChoice;
  language: LanguageChoice;
  setTheme: (theme: ThemeChoice) => void;
  setLanguage: (language: LanguageChoice) => void;
  /** Extensions ajoutées dans « Apps par défaut » */
  customExtensions: string[];
  setCustomExtensions: (extensions: string[]) => void;
  /** Paquets Homebrew exclus des mises à jour (« cask:mp3tag ») */
  brewExcluded: string[];
  setBrewExcluded: (ids: string[]) => void;
  /** Derniers dossiers analysés dans « Explorer le disque », du plus récent au plus ancien */
  recentScans: string[];
  addRecentScan: (path: string) => void;
  removeRecentScan: (path: string) => void;
  /** Derniers tests de débit (networkQuality), du plus récent au plus ancien */
  speedTests: SpeedResult[];
  addSpeedTest: (result: SpeedResult) => void;
  /** La liste des appareils ne se lit qu'avec les droits administrateur sur ce Mac */
  lanNeedsAdmin: boolean;
  setLanNeedsAdmin: (value: boolean) => void;
  /** Largeur de la barre latérale choisie à la souris ; null : celle du plus long libellé */
  sidebarWidth: number | null;
  setSidebarWidth: (width: number | null) => void;
  /** Dernière ouverture de chaque outil (ms), pour les pages de section */
  toolUsage: Record<string, number>;
  markUsed: (id: string) => void;
  /** Commandes Mole dont l'aperçu (--dry-run) est décoché par défaut */
  dryRunOff: string[];
  setDryRunOff: (id: string, off: boolean) => void;
  /** Préférences de la version Swift déjà reprises (une seule fois) */
  swiftMigrated: boolean;
  /**
   * Éléments de démarrage « à vérifier » marqués OK : chemin du plist → sa date de modification
   * au moment du OK. Si le plist change, l'élément redevient à vérifier.
   */
  startupReviewed: Record<string, number | null>;
  setStartupReviewed: (entries: { path: string; modified: number | null }[], ok: boolean) => void;
};

export type SpeedResult = { download: number | null; upload: number | null; responsiveness: number | null; baseRtt: number | null; interface: string | null; time: number };

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      theme: "systeme",
      language: "systeme",
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      customExtensions: [],
      setCustomExtensions: (customExtensions) => set({ customExtensions }),
      brewExcluded: [],
      setBrewExcluded: (brewExcluded) => set({ brewExcluded }),
      recentScans: [],
      addRecentScan: (path) => set((s) => ({ recentScans: [path, ...s.recentScans.filter((p) => p !== path)].slice(0, 5) })),
      removeRecentScan: (path) => set((s) => ({ recentScans: s.recentScans.filter((p) => p !== path) })),
      speedTests: [],
      addSpeedTest: (result) => set((s) => ({ speedTests: [result, ...s.speedTests].slice(0, 12) })),
      lanNeedsAdmin: false,
      setLanNeedsAdmin: (lanNeedsAdmin) => set({ lanNeedsAdmin }),
      sidebarWidth: null,
      toolUsage: {},
      markUsed: (id) => set((s) => ({ toolUsage: { ...s.toolUsage, [id]: Date.now() } })),
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
      dryRunOff: [],
      setDryRunOff: (id, off) => set((s) => ({ dryRunOff: off ? [...new Set([...s.dryRunOff, id])] : s.dryRunOff.filter((x) => x !== id) })),
      swiftMigrated: false,
      startupReviewed: {},
      setStartupReviewed: (entries, ok) => set((s) => {
        const next = { ...s.startupReviewed };
        for (const e of entries) {
          if (ok) next[e.path] = e.modified;
          else delete next[e.path];
        }
        return { startupReviewed: next };
      }),
    }),
    { name: "octopus-settings", partialize: ({ theme, language, customExtensions, brewExcluded, recentScans, speedTests, lanNeedsAdmin, sidebarWidth, toolUsage, dryRunOff, swiftMigrated, startupReviewed }) => ({ theme, language, customExtensions, brewExcluded, recentScans, speedTests, lanNeedsAdmin, sidebarWidth, toolUsage, dryRunOff, swiftMigrated, startupReviewed }) },
  ),
);

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

/** « Système » suit macOS : clair, ou noir en mode sombre. */
function applyTheme(choice: ThemeChoice) {
  const theme = choice === "systeme" ? (darkQuery.matches ? "noir" : "clair") : choice;
  document.documentElement.dataset.theme = theme;
}

let menuLanguage: string | null = null;

function applyLanguage(choice: LanguageChoice) {
  const language = choice === "systeme" ? systemLanguage() : choice;
  document.documentElement.lang = language;
  if (i18next.language !== language) i18next.changeLanguage(language);
  // Le menu de l'app (construit par Rust) suit la langue de l'interface
  if (menuLanguage !== language) {
    menuLanguage = language;
    ipc.setMenuLanguage(language).catch(() => {});
  }
}

/** À appeler une fois au lancement : applique les préférences et suit leurs changements. */
export function startSettingsSync() {
  const apply = () => {
    const { theme, language } = useSettings.getState();
    applyTheme(theme);
    applyLanguage(language);
  };
  apply();
  useSettings.subscribe(apply);
  darkQuery.addEventListener("change", apply);
}

type SwiftPrefs = { theme: ThemeChoice | null; language: "fr" | "en" | null; brewExcluded: string[]; customExtensions: string[] };

/**
 * Reprend une fois les préférences de la version Swift (thème, langue, exclusions Homebrew,
 * extensions des apps par défaut). Les listes sont fusionnées avec celles déjà présentes.
 */
export async function migrateSwiftPreferences() {
  if (useSettings.getState().swiftMigrated) return;
  try {
    const prefs = await invoke<SwiftPrefs | null>("swift_preferences");
    if (prefs) {
      useSettings.setState((s) => ({
        theme: prefs.theme ?? s.theme,
        language: prefs.language ?? s.language,
        brewExcluded: [...new Set([...s.brewExcluded, ...prefs.brewExcluded])],
        customExtensions: [...new Set([...s.customExtensions, ...prefs.customExtensions])],
      }));
    }
    useSettings.setState({ swiftMigrated: true });
  } catch {
    // Réessayé au prochain lancement
  }
}
