import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Channel } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import { decodeBase64, pty, type PtyEvent } from "./ipc";

type Props = {
  /// Ligne exécutée par `zsh -l -c`. Une nouvelle valeur de `runKey` relance un terminal propre.
  commandLine: string;
  runKey: number;
  onExit: (code: number | null, signal: string | null, stats: { bytes: number; millis: number }) => void;
};

/// Terminal intégré : xterm.js côté page, PTY côté Rust.
export default function TerminalView({ commandLine, runKey, onExit }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({
      fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace",
      fontSize: 12,
      cursorBlink: true,
      allowProposedApi: true,
      theme: { background: "#0f1020", foreground: "#e6e6f0", cursor: "#3fbed6" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    fit.fit();
    term.focus();

    let id: number | null = null;
    let disposed = false;
    let bytes = 0;
    const start = performance.now();

    const channel = new Channel<PtyEvent>();
    channel.onmessage = (message) => {
      // Terminal déjà remplacé par un nouveau lancement : on ignore la fin de l'ancien
      if (disposed) return;
      if (message.event === "output") {
        const chunk = decodeBase64(message.data.data);
        bytes += chunk.length;
        term.write(chunk);
      } else {
        id = null;
        onExitRef.current(message.data.code, message.data.signal, { bytes, millis: Math.round(performance.now() - start) });
      }
    };

    pty
      .spawn(commandLine, term.cols, term.rows, channel)
      .then((sessionId) => {
        if (disposed) pty.kill(sessionId);
        else id = sessionId;
      })
      .catch((error) => term.write(`\r\n\x1b[31mÉchec du lancement : ${error}\x1b[0m\r\n`));

    // Clavier → PTY (flèches, Entrée, Ctrl-C…)
    const input = term.onData((data) => {
      if (id !== null) pty.write(id, data);
    });
    const resize = term.onResize(({ cols, rows }) => {
      if (id !== null) pty.resize(id, cols, rows);
    });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host.current);

    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      resize.dispose();
      if (id !== null) pty.kill(id);
      term.dispose();
    };
    // runKey : chaque lancement repart d'un terminal neuf, comme TerminalSession.Run en Swift
  }, [runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="terminal-host" ref={host} />;
}
