// État global de l'interface : outil affiché, manifeste, état de Mole.
import { create } from "zustand";
import { ipc, isNewer, type AppInfo, type CommandManifest, type MoleState } from "../lib/ipc";
import { useSession } from "../terminal/session";
import { securityApi, worst, type Check } from "../features/security/api";

export const HOME = "home";
export const SETTINGS = "settings";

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
  select: (id: string) => void;
  load: () => Promise<void>;
  refreshMole: () => Promise<void>;
};

export const useApp = create<AppState>((set, get) => ({
  selection: HOME,
  manifest: null,
  mole: null,
  latestMole: null,
  info: null,
  error: null,
  security: null,
  securityLoading: false,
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
    // Une seule requête à GitHub par lancement (60 par heure sans compte)
    ipc.moleLatest().then((latestMole) => set({ latestMole })).catch(() => {});
  },
  refreshMole: async () => {
    try {
      set({ mole: await ipc.moleDetect() });
    } catch (e) {
      set({ error: String(e) });
    }
  },
}));

/** Commandes visibles sur ce Mac (slim est réservé à Apple Silicon). */
export function visibleCommands(manifest: CommandManifest, info: AppInfo | null) {
  return manifest.commands.filter((c) => !c.requiresAppleSilicon || info?.arch !== "x86_64");
}

/** Version plus récente de Mole disponible, ou null. */
export function moleUpdate(mole: MoleState | null, latest: string | null) {
  if (mole?.state !== "installed" || !mole.version || !latest) return null;
  return isNewer(latest, mole.version) ? latest : null;
}
