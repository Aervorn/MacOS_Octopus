// Un seul terminal xterm.js pour toute l'app, créé une fois : il survit aux changements
// d'outil (une commande continue de s'afficher en arrière-plan, comme dans l'app Swift).
// Son élément DOM est déplacé dans la vue qui l'affiche (TerminalDock).

import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

let terminal: Terminal | null = null;
let fit: FitAddon | null = null;
let element: HTMLDivElement | null = null;

export function getTerminal() {
  if (!terminal) {
    terminal = new Terminal({
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontSize: 12,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 10000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: {
        background: "#0d0d10",
        foreground: "#e6e6ec",
        cursor: "#3fbed6",
        selectionBackground: "rgba(63, 190, 214, 0.35)",
      },
    });
    fit = new FitAddon();
    terminal.loadAddon(fit);
    // xterm.js mesure ses caractères à l'ouverture : l'élément doit être dans le document.
    // Hors de toute vue, il attend dans un « parking » invisible.
    element = document.createElement("div");
    element.className = "xterm-host";
    parking().appendChild(element);
    terminal.open(element);
  }
  return { terminal, fit: fit!, element: element! };
}

function parking() {
  let lot = document.getElementById("xterm-parking");
  if (!lot) {
    lot = document.createElement("div");
    lot.id = "xterm-parking";
    lot.setAttribute("aria-hidden", "true");
    lot.style.cssText = "position: fixed; left: -10000px; top: 0; width: 800px; height: 400px; overflow: hidden;";
    document.body.appendChild(lot);
  }
  return lot;
}

/** Remet le terminal au parking quand plus aucune vue ne l'affiche (il continue de recevoir). */
export function parkTerminal() {
  if (element) parking().appendChild(element);
}

/** Taille actuelle en colonnes et lignes (après ajustement au conteneur). */
export function fitTerminal() {
  const { terminal, fit } = getTerminal();
  try {
    fit.fit();
  } catch {
    // Conteneur pas encore mesurable : on garde la taille précédente
  }
  return { cols: terminal.cols, rows: terminal.rows };
}

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
