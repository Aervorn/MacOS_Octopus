// Types et appels de l'outil Homebrew (miroir de tools/homebrew.rs).
import { launchCommand } from "../../lib/launch";

export type Kind = "formula" | "cask";
export type Package = {
  id: string; name: string; kind: Kind; version: string; description: string | null; homepage: string | null;
  onRequest: boolean; pinned: boolean; outdated: boolean; autoUpdates: boolean; installedOn: number | null;
  appNames: string[]; appPath: string | null;
};
export type Outdated = { id: string; name: string; kind: Kind; installed: string; available: string; pinned: boolean };
export type Service = { name: string; status: string; user: string | null; file: string | null; exitCode: number | null };
export type StuckCask = { cask: string; appName: string; leftoverPath: string; installedPath: string };
export type Drift = { id: string; cask: string; appPath: string; recorded: string; actual: string; latest: string | null; autoUpdates: boolean; isCurrent: boolean };
export type Status = { brewPath: string | null; prefix: string | null; packages: Package[]; outdated: Outdated[]; services: Service[]; stuck: StuckCask[]; drifts: Drift[] };
export type Maintenance = { cleanup: string | null; autoremove: string[] };
export type Adoptable = { path: string; name: string; version: string; cask: string; caskVersion: string; versionMatches: boolean };
export type Duplicate = { bundleId: string; name: string; copies: { path: string; version: string; cask: string | null }[] };
export type Coherence = { adoptable: Adoptable[]; duplicates: Duplicate[]; catalogMissing: boolean };

export type BrewRequest = {
  action: "install" | "upgrade" | "info" | "pin" | "uninstall" | "adopt" | "adoptMany" | "reinstallCask" | "repairUpgrade" | "cleanup" | "autoremove" | "doctor";
  ids?: string[]; id?: string; all?: boolean; zap?: boolean; force?: boolean; path?: string; leftover?: string;
};
export const brewLaunch = (request: BrewRequest) => launchCommand("brew_terminal", { request });

export type Details = {
  id: string; name: string; title: string | null; description: string | null; homepage: string | null; license: string | null; tap: string | null;
  latest: string | null; installed: string[]; dependencies: string[]; buildDependencies: string[]; usedBy: string[]; conflicts: string[];
  apps: string[]; caveats: string | null; deprecated: string | null; autoUpdates: boolean; pinned: boolean; outdated: boolean;
  size: number | null; location: string | null;
};
