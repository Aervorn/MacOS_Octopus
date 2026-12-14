// État global de l'interface : outil affiché, manifeste, état de Mole.
import { create } from "zustand";
import { ipc, isNewer, type AppInfo, type CommandManifest, type MoleState } from "../lib/ipc";
import { useSession } from "../terminal/session";
import { securityApi, worst, type Check } from "../features/security/api";
import { useSettings } from "../lib/settings";

export const HOME = "home";
export const SETTINGS = "settings";
/** Page d'une section de la barre latérale : « section:<identifiant de catégorie> ». */
export const SECTION_PREFIX = "section:";
export const sectionSelection = (categoryId: string) => SECTION_PREFIX + categoryId;
export const sectionOf = (selection: string) => (selection.startsWith(SECTION_PREFIX) ? selection.slice(SECTION_PREFIX.length) : null);

type AppState = {
  selection: string;
  manifest: CommandManifest | null;
  mole: MoleState | null;
  /** Dernière version publiée de Mole, si GitHub a répondu. */
  latestMole: string | null;
  info: AppInfo | null;
  error: string | null;
  /** Dernières vérifications de sécurité (partagées entre l'accueil et la vue Sécurité). */
  security: { checks: Check[]; at: number } | null;
  securityLoading: boolean;
  refreshSecurity: () => Promise<void>;
  /** Éléments de démarrage à vérifier (dernière lecture), null tant qu'ils n'ont pas été lus */
  startupProblems: number | null;
  /** App à ouvrir dans l'Inspecteur (choisie ou déposée depuis la page Sécurité) */
  pendingInspect: string | null;
  inspectApp: (path: string) => void;
  select: (id: string) => void;
  load: () => Promise<void>;
  refreshMole: () => Promise<void>;
  /** Redemande la dernière version de Mole à GitHub (60 requêtes par heure sans compte). */
  refreshLatestMole: () => Promise<void>;
};

let latestInFlight = false;

export const useApp = create<AppState>((set, get) => ({
  selection: HOME,
  manifest: null,
  mole: null,
  latestMole: null,
  info: null,
  error: null,
  security: null,
  securityLoading: false,
  pendingInspect: null,
  startupProblems: null,
  inspectApp: (path) => {
    set({ pendingInspect: path });
    get().select("inspector");
  },
  refreshSecurity: async () => {
    if (get().securityLoading) return;
    set({ securityLoading: true });
    try {
      const checks = await securityApi.checks();
      set({ security: { checks, at: Date.now() } });
      // Lecture du journal plus lente : la carte XProtect Remediator se complète ensuite
      const scans = await securityApi.scans();
      set((s) => s.security ? {
        security: {
          ...s.security,
          checks: s.security.checks.map((c) => c.id === "xpr" ? { ...c, level: worst(c.level, scans.level), detail: [...c.detail, scans.summary] } : c),
        },
      } : s);
    } catch (e) {
      set({ error: String(e) });
    }
    set({ securityLoading: false });
  },
  select: (selection) => {
    // Chaque outil a son terminal : on n'hérite pas de la commande terminée du précédent
    useSession.getState().switchContext(selection);
    // Dernière utilisation de chaque outil, affichée sur les pages de section
    if (get().manifest?.commands.some((c) => c.id === selection)) useSettings.getState().markUsed(selection);
    set({ selection });
  },
  load: async () => {
    try {
      const [manifest, info] = await Promise.all([ipc.moleManifest(), ipc.appInfo()]);
      set({ manifest, info });
    } catch (e) {
      set({ error: String(e) });
    }
    await get().refreshMole();
    // Vérifications de sécurité : quelques secondes, sans droits administrateur
    get().refreshSecurity();
    // Une requête à GitHub par lancement (60 par heure sans compte), refaite si elle échoue
    get().refreshLatestMole();
  },
  refreshMole: async () => {
    try {
      const mole = await ipc.moleDetect();
      set({ mole });
      // Mole vient d'être installé, ou GitHub n'avait pas répondu au lancement
      if (mole.state === "installed" && get().latestMole === null) get().refreshLatestMole();
    } catch (e) {
      set({ error: String(e) });
    }
  },
  refreshLatestMole: async () => {
    if (latestInFlight) return;
    latestInFlight = true;
    try {
      const latestMole = await ipc.moleLatest();
      if (latestMole) set({ latestMole });
    } catch {
      // Réessayé à la prochaine détection, ou par le lien des Réglages
    }
    latestInFlight = false;
  },
}));

// Une commande terminée a pu mettre Mole à jour (brew upgrade, mo update…) : la barre latérale relit sa version.
// L'abonnement est ici pour que le terminal n'ait pas à importer ce fichier (import circulaire).
useSession.subscribe((s, previous) => {
  if (s.exit && s.exit !== previous.exit) useApp.getState().refreshMole();
});

/** Commandes visibles sur ce Mac (slim est réservé à Apple Silicon, « Désinstaller Mole » est dans les Réglages). */
export function visibleCommands(manifest: CommandManifest, info: AppInfo | null) {
  return manifest.commands.filter((c) => !c.hidden && (!c.requiresAppleSilicon || info?.arch !== "x86_64"));
}

/** Version plus récente de Mole disponible, ou null. */
export function moleUpdate(mole: MoleState | null, latest: string | null) {
  if (mole?.state !== "installed" || !mole.version || !latest) return null;
  return isNewer(latest, mole.version) ? latest : null;
}
