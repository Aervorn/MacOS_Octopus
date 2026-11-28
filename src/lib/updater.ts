// Mises à jour d'Octopus (plugin updater de Tauri, à la place de Sparkle).
// Vérification au lancement puis chaque jour ; l'installation se fait sur demande, depuis le
// bandeau ou les réglages, puis Octopus se relance.

import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

type UpdaterState = {
  update: Update | null;
  checking: boolean;
  /** Progression du téléchargement, de 0 à 1 (`null` : pas en cours). */
  progress: number | null;
  error: string | null;
  lastCheck: Date | null;
  /** Bandeau fermé par « Plus tard » : il revient au prochain lancement. */
  dismissed: boolean;
  checkNow: () => Promise<void>;
  install: () => Promise<void>;
  dismiss: () => void;
};

export const useUpdater = create<UpdaterState>((set, get) => ({
  update: null,
  checking: false,
  progress: null,
  error: null,
  lastCheck: null,
  dismissed: false,

  checkNow: async () => {
    if (get().checking || get().progress !== null) return;
    set({ checking: true, error: null });
    try {
      const update = await check();
      set({ update, lastCheck: new Date() });
    } catch (e) {
      set({ error: String(e), lastCheck: new Date() });
    }
    set({ checking: false });
  },

  install: async () => {
    const update = get().update;
    if (!update) return;
    set({ progress: 0, error: null });
    let total = 0;
    let received = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") {
          received += event.data.chunkLength;
          set({ progress: total > 0 ? Math.min(1, received / total) : null });
        }
      });
      await relaunch();
    } catch (e) {
      set({ progress: null, error: String(e) });
    }
  },

  dismiss: () => set({ dismissed: true }),
}));

/** À appeler une fois au lancement. Rien en développement : il n'y a pas de version publiée à comparer. */
export function startUpdateChecks() {
  if (import.meta.env.DEV) return;
  const run = () => useUpdater.getState().checkNow();
  window.setTimeout(run, 5000);
  window.setInterval(run, 24 * 60 * 60 * 1000);
}
