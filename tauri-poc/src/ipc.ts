// Appels vers Rust, typés à la main pour le prototype (tauri-specta les générera plus tard).
import { Channel, invoke } from "@tauri-apps/api/core";

export type PtyEvent =
  | { event: "output"; data: { data: string } }
  | { event: "exit"; data: { code: number | null; signal: string | null } };

export const pty = {
  spawn: (commandLine: string, cols: number, rows: number, onEvent: Channel<PtyEvent>) =>
    invoke<number>("pty_spawn", { commandLine, cols, rows, onEvent }),
  write: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  kill: (id: number) => invoke<void>("pty_kill", { id }),
};

export type PrivilegedResult = { method: "sudo" | "osascript"; output: string; millis: number };
export const touchIdStatus = () => invoke<boolean>("touch_id_status");
export const privilegedRun = () => invoke<PrivilegedResult>("privileged_run");

export type AppIcon = { path: string; dataUrl: string; bytes: number; pixels: number; millis: number };
export const appIcon = (path: string, size: number) => invoke<AppIcon>("app_icon", { path, size });

export type BuildInfo = {
  runningArch: string;
  translated: boolean;
  executable: string;
  archs: string;
  bundle: string | null;
  signature: string;
  macosVersion: string;
};
export const buildInfo = () => invoke<BuildInfo>("build_info");

export type FdaReport = { probe: string | null; app: boolean | null; child: boolean | null; childOutput: string };
export const fdaCheck = () => invoke<FdaReport>("fda_check");
export const openFdaSettings = () => invoke<void>("open_fda_settings");

/// base64 → octets, pour xterm.js
export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
