// Surveillance en arrière-plan (côté Rust) : réglages, résultats, notifications, ouverture à
// la connexion. La page ne fait qu'afficher et modifier : les vérifications tournent même
// fenêtre fermée.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { useApp } from "../app/store";
import { useSettings } from "./settings";

export type CheckId = "homebrew" | "mole" | "disk" | "security" | "cleanup" | "launchItems" | "macos";
export type CheckSetting = { enabled: boolean; everyHours: number };
export type MonitorSettings = {
  monitoring: boolean;
  menuBar: boolean;
  quietHours: boolean;
  quietStart: number;
  quietEnd: number;
  checks: Record<CheckId, CheckSetting>;
  diskThresholdGb: number;
  cleanupThresholdGb: number;
};
export type Finding = { check: CheckId; target: string; count: number; items: string[]; bytes: number | null; fingerprint: string };
export type MonitorInfo = { settings: MonitorSettings; findings: Finding[]; busy: boolean; lastRun: Partial<Record<CheckId, number>> };
export type NotificationPermission = "notDetermined" | "denied" | "authorized" | "unknown";

/** Ordre d'affichage, outil lié et explication de chaque vérification. */
export const CHECKS: { id: CheckId; title: string; detail: string }[] = [
  { id: "homebrew", title: "Mises à jour Homebrew", detail: "Paquets à mettre à jour, hors paquets épinglés et exclus." },
  { id: "mole", title: "Nouvelle version de Mole", detail: "Version publiée sur GitHub plus récente que celle installée." },
  { id: "disk", title: "Espace disque faible", detail: "Espace libre sous le seuil choisi." },
  { id: "security", title: "Vérifications de sécurité", detail: "Un point passe en alerte (SIP, Gatekeeper, XProtect…)." },
  { id: "cleanup", title: "Nettoyage conseillé", detail: "Aperçu de « mo clean » : rien n'est supprimé. Parcourt le disque, plusieurs minutes parfois." },
  { id: "launchItems", title: "Nouvel élément de démarrage", detail: "Une app installe un LaunchAgent ou un LaunchDaemon." },
  { id: "macos", title: "Mises à jour de macOS", detail: "Mises à jour de macOS et des données de sécurité (serveur d'Apple)." },
];

/** Fréquences proposées, en heures. */
export const FREQUENCIES = [1, 3, 6, 12, 24, 72, 168];

export const NOTIFICATION_SETTINGS_URL = "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=io.github.aervorn.octopus";

export const monitorApi = {
  get: () => invoke<MonitorInfo>("monitor_get"),
  set: (settings: MonitorSettings) => invoke<MonitorInfo>("monitor_set", { settings }),
  checkNow: () => invoke<void>("monitor_check_now"),
  acknowledge: (check: CheckId) => invoke<void>("monitor_acknowledge", { check }),
  permission: () => invoke<NotificationPermission>("notifications_permission"),
  requestPermission: () => invoke<NotificationPermission>("notifications_request"),
  testNotification: () => invoke<void>("notifications_test"),
  autostart: () => invoke<boolean>("autostart_get"),
  setAutostart: (enabled: boolean) => invoke<boolean>("autostart_set", { enabled }),
};

type MonitorState = {
  info: MonitorInfo | null;
  update: (change: Partial<MonitorSettings>) => Promise<void>;
};

export const useMonitor = create<MonitorState>((set, get) => ({
  info: null,
  update: async (change) => {
    const current = get().info;
    if (!current) return;
    const settings = { ...current.settings, ...change };
    set({ info: { ...current, settings } });
    try {
      set({ info: await monitorApi.set(settings) });
    } catch {
      set({ info: await monitorApi.get().catch(() => current) });
    }
  },
}));

/** À appeler une fois au lancement. */
export function startMonitor() {
  monitorApi.get().then((info) => useMonitor.setState({ info })).catch(() => {});
  listen<MonitorInfo>("monitor-changed", (event) => useMonitor.setState({ info: event.payload }));
  // Clic sur une notification ou sur une ligne du menu de la barre des menus
  listen<string>("open-tool", (event) => useApp.getState().select(event.payload));

  // Les exclusions Homebrew de la page servent aussi à la vérification en arrière-plan
  const syncExcluded = () => invoke("monitor_set_brew_excluded", { ids: useSettings.getState().brewExcluded }).catch(() => {});
  syncExcluded();
  let excluded = useSettings.getState().brewExcluded;
  useSettings.subscribe((s) => {
    if (s.brewExcluded !== excluded) {
      excluded = s.brewExcluded;
      syncExcluded();
    }
  });

  // Ouvrir Éléments de démarrage vaut accusé de réception des nouveaux éléments signalés
  let selection = useApp.getState().selection;
  useApp.subscribe((s) => {
    if (s.selection === selection) return;
    selection = s.selection;
    const pending = useMonitor.getState().info?.findings.some((f) => f.check === "launchItems");
    if (selection === "startup" && pending) monitorApi.acknowledge("launchItems").catch(() => {});
  });
}
