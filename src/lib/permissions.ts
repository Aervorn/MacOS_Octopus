// Accès complet au disque, relu quand Octopus revient au premier plan (après Réglages Système).
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

export type AccessStatus = "granted" | "missing" | "unknown";
export const FULL_DISK_ACCESS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

type PermissionsState = { fullDiskAccess: AccessStatus; appPath: string | null; refresh: () => Promise<void> };

export const usePermissions = create<PermissionsState>((set) => ({
  fullDiskAccess: "unknown",
  appPath: null,
  refresh: async () => {
    try { set(await invoke<{ fullDiskAccess: AccessStatus; appPath: string | null }>("permissions")); } catch { /* état inconnu */ }
  },
}));

export function startPermissionChecks() {
  const refresh = () => usePermissions.getState().refresh();
  refresh();
  window.addEventListener("focus", refresh);
}
