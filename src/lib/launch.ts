// Lancements dans le terminal intégré pour les outils natifs (commandes construites par Rust).
import { invoke, type Channel } from "@tauri-apps/api/core";
import type { Launch, PtyEvent } from "./ipc";

export function launchCommand(command: string, args: Record<string, unknown>): Launch {
  return (cols: number, rows: number, onEvent: Channel<PtyEvent>) => invoke<number>(command, { ...args, cols, rows, onEvent });
}
