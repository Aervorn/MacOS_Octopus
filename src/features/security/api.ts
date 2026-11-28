import { invoke } from "@tauri-apps/api/core";
import type { Text } from "../../lib/text";

export type Level = "good" | "info" | "warning" | "bad" | "unknown";
export type Check = { id: string; title: Text; symbol: string; level: Level; value: Text; detail: Text[][] };
export type PendingUpdate = { label: string; title: string; version: string | null; isMacOs: boolean; needsRestart: boolean };

export const securityApi = {
  checks: () => invoke<Check[]>("security_checks"),
  scans: () => invoke<{ level: Level; summary: Text[] }>("security_remediator_scans"),
  updates: () => invoke<PendingUpdate[]>("security_list_updates"),
};

const ORDER: Level[] = ["good", "info", "warning", "bad", "unknown"];
export const worst = (a: Level, b: Level) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/** Résumé pour l'accueil : vérifications concluantes sur celles qui comptent (hors info et inconnues). */
export function summarize(checks: Check[]) {
  const counted = checks.filter((c) => c.level !== "info" && c.level !== "unknown");
  const ok = counted.filter((c) => c.level === "good").length;
  const problems = checks.filter((c) => c.level === "warning" || c.level === "bad").length;
  const overall = checks.filter((c) => c.level !== "info").map((c) => c.level).reduce(worst, "good" as Level);
  return { ok, total: counted.length, problems, overall };
}

export const levelColor = (level: Level) =>
  level === "good" ? "var(--level-ok)" : level === "warning" ? "var(--level-warn)" : level === "bad" ? "var(--level-high)" : "var(--cat-gray-ink)";
