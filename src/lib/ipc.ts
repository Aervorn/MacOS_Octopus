// Appels vers Rust. Types écrits à la main en miroir des structs serde
// (tauri-specta n'existe qu'en préversion pour Tauri 2 ; à réévaluer plus tard).

import { Channel, invoke } from "@tauri-apps/api/core";

export type AppInfo = { version: string; arch: "aarch64" | "x86_64" | string; build: string | null };

export type OptionType = "toggle" | "path" | "number" | "text";

export type Category = { id: string; title: string; symbol: string; color: string | null };

export type CommandOption = {
  flag: string;
  type: OptionType;
  label: string;
  default: boolean | number | string | null;
  danger: boolean | null;
  excludes: string[] | null;
};

export type Command = {
  id: string;
  category: string;
  title: string;
  subtitle: string | null;
  symbol: string;
  argv: string[];
  mode: "terminal" | "update";
  nativeView: string | null;
  destructive: boolean | null;
  requiresAppleSilicon: boolean | null;
  /** Absente de la barre latérale (lancée d'ailleurs) */
  hidden: boolean | null;
  positional: { type: OptionType; label: string; multiple: boolean | null } | null;
  options: CommandOption[] | null;
  actions: { id: string; title: string; argv: string[] }[] | null;
};

export type CommandManifest = {
  schemaVersion: number;
  testedMoleVersions: string[];
  categories: Category[];
  commands: Command[];
};

export type MoleState =
  | { state: "missing" }
  | { state: "installed"; path: string; version: string | null; method: "homebrew" | "script"; brew: string | null };

/** Valeurs saisies dans la fiche d'une commande (miroir de CommandInput en Rust). */
export type CommandInput = {
  toggles: Record<string, boolean>;
  values: Record<string, string>;
  positional: string;
};

export type Preview = { arguments: string[]; liveRun: boolean; dangerous: boolean };

export type PtyEvent =
  | { event: "output"; data: { data: string } }
  | { event: "exit"; data: { code: number | null; signal: string | null } };

/** Shells où la complétion de mo est installée, et shell de session. */
export type CompletionStatus = { shells: string[]; loginShell: string | null };

/** Dossiers scannés par `mo purge` : `custom` vide, Mole prend ses dossiers habituels. */
export type PurgePaths = { custom: PurgeFolder[]; defaults: PurgeFolder[] };
export type PurgeFolder = { path: string; exists: boolean };

/** Les lancements renvoient l'identifiant de la session du terminal. */
type Launch = (cols: number, rows: number, onEvent: Channel<PtyEvent>) => Promise<number>;

export const ipc = {
  appInfo: () => invoke<AppInfo>("app_info"),
  setMenuLanguage: (language: string) => invoke<void>("set_menu_language", { language }),
  moleManifest: () => invoke<CommandManifest>("mole_manifest"),
  moleDetect: () => invoke<MoleState>("mole_detect"),
  moleLatest: () => invoke<string | null>("mole_latest"),
  molePreview: (commandId: string, input: CommandInput) => invoke<Preview>("mole_preview", { commandId, input }),

  moleTouchidStatus: () => invoke<boolean>("mole_touchid_status"),
  moleCompletionStatus: () => invoke<CompletionStatus>("mole_completion_status"),
  molePurgePathsGet: () => invoke<PurgePaths>("mole_purge_paths_get"),
  molePurgePathsSet: (paths: string[]) => invoke<PurgePaths>("mole_purge_paths_set", { paths }),

  moleRun: (commandId: string, input: CommandInput, actionId: string | null): Launch =>
    (cols, rows, onEvent) => invoke<number>("mole_run", { commandId, input, actionId, cols, rows, onEvent }),
  moleInstall: (): Launch => (cols, rows, onEvent) => invoke<number>("mole_install", { cols, rows, onEvent }),
  moleUpdate: (): Launch => (cols, rows, onEvent) => invoke<number>("mole_update", { cols, rows, onEvent }),

  ptyWrite: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: number) => invoke<void>("pty_kill", { id }),
};

export type { Launch };

/** Vrai si `latest` est plus récente que `installed` (1.10 > 1.9), comme en Rust. */
export function isNewer(latest: string, installed: string): boolean {
  const a = latest.split(".").map(Number), b = installed.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}
