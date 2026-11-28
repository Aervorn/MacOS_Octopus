// Commande affichée dans le terminal intégré (portage de TerminalSession.swift).
//
// Une commande appartient à l'outil qui l'a lancée (`context`) : elle n'est visible que là.
// Changer d'outil oublie une commande terminée ; une commande en cours continue, masquée,
// et réapparaît dans son outil.

import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import { ipc, type Launch, type PtyEvent } from "../lib/ipc";
import { decodeBase64, fitTerminal, getTerminal } from "./xterm";

export type Run = {
  /** Identifiant de la session côté Rust (null tant que le lancement n'a pas répondu). */
  sessionId: number | null;
  /** Ligne affichée au-dessus du terminal, ex. « mo clean --dry-run ». */
  title: string;
  /** Outil (identifiant de la barre latérale) qui a lancé la commande. */
  context: string;
};

type SessionState = {
  run: Run | null;
  running: boolean;
  exit: { code: number | null; signal: string | null } | null;
  start: (title: string, context: string, launch: Launch, onEnd?: () => void) => Promise<void>;
  stop: () => void;
  clear: () => void;
  switchContext: (context: string) => void;
};

let inputBound = false;

export const useSession = create<SessionState>((set, get) => ({
  run: null,
  running: false,
  exit: null,

  start: async (title, context, launch, onEnd) => {
    if (get().running) return;
    const { terminal } = getTerminal();
    terminal.reset();
    set({ run: { sessionId: null, title, context }, running: true, exit: null });

    // Clavier → PTY, branché une seule fois pour toute la vie du terminal
    if (!inputBound) {
      inputBound = true;
      terminal.onData((data) => {
        const id = useSession.getState().run?.sessionId;
        if (id != null && useSession.getState().running) ipc.ptyWrite(id, data);
      });
      terminal.onResize(({ cols, rows }) => {
        const id = useSession.getState().run?.sessionId;
        if (id != null && useSession.getState().running) ipc.ptyResize(id, cols, rows);
      });
    }

    const channel = new Channel<PtyEvent>();
    channel.onmessage = (message) => {
      if (message.event === "output") {
        terminal.write(decodeBase64(message.data.data));
      } else {
        set({ running: false, exit: message.data });
        onEnd?.();
        // Une commande a pu mettre Mole à jour (brew upgrade, mo update…) : la barre latérale relit sa version
        import("../app/store").then((m) => m.useApp.getState().refreshMole()).catch(() => {});
      }
    };

    const { cols, rows } = fitTerminal();
    try {
      const sessionId = await launch(cols, rows, channel);
      set((s) => (s.run ? { run: { ...s.run, sessionId } } : s));
      terminal.focus();
      // La taille de départ a pu être mesurée avant que le terminal arrive dans sa vue (au
      // « parking », plus petit) et un redimensionnement survenu pendant le lancement n'a pas pu
      // être transmis (pas encore d'identifiant) : on renvoie la taille réelle au PTY, sinon les
      // interfaces plein écran comme « mo status » se dessinent à la mauvaise taille et défilent.
      const sync = () => {
        if (useSession.getState().run?.sessionId !== sessionId || !useSession.getState().running) return;
        const size = fitTerminal();
        ipc.ptyResize(sessionId, size.cols, size.rows).catch(() => {});
      };
      sync();
      requestAnimationFrame(() => requestAnimationFrame(sync));
    } catch (error) {
      terminal.write(`\x1b[31m${String(error)}\x1b[0m\r\n`);
      set({ running: false, exit: { code: null, signal: null } });
    }
  },

  stop: () => {
    const id = get().run?.sessionId;
    if (id != null && get().running) ipc.ptyKill(id);
  },

  clear: () => {
    if (get().running) return;
    getTerminal().terminal.reset();
    set({ run: null, exit: null });
  },

  switchContext: (context) => {
    const { run, running } = get();
    if (!running && run && run.context !== context) get().clear();
  },
}));
