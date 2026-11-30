// État en direct de chaque outil, pour les pages de section et les pastilles de la barre latérale.
// Uniquement des informations déjà connues d'Octopus (vérifications de sécurité, surveillance,
// version de Mole, résultats VirusTotal) ou des lectures de fichiers très rapides : ouvrir une
// page de section ne lance aucune analyse.

import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTr } from "../../i18n";
import { moleUpdate, useApp } from "../../app/store";
import { ipc, type CompletionStatus } from "../../lib/ipc";
import { useMonitor, type Finding } from "../../lib/monitor";
import * as fmt from "../../lib/format";
import { parseMoleDate, type MoleHistory } from "../../lib/mole";
import { useSession } from "../../terminal/session";
import { summarize } from "../security/api";
import { useVirusTotal } from "../virustotal/api";
import { countProblems, type LaunchItem } from "../startup/LaunchItemsView";
import { useMoleStatus } from "../../lib/useMoleStatus";

export type StatusLevel = "ok" | "warn" | "danger" | "muted";
export type ToolStatus = {
  text: string;
  level: StatusLevel;
  /** Compte pour la pastille de la section (Mole absent : signalé ailleurs, pas ici) */
  alert?: boolean;
};

const NO_FINDINGS: Finding[] = [];

/** États connus sans rien lancer : sécurité, surveillance, Mole, VirusTotal. */
export function useToolStatuses(): Record<string, ToolStatus> {
  const { tr } = useTr();
  const security = useApp((s) => s.security);
  const mole = useApp((s) => s.mole);
  const latest = useApp((s) => s.latestMole);
  const manifest = useApp((s) => s.manifest);
  // Sélectionner l'objet tel quel : un « ?? [] » dans le sélecteur crée un nouveau tableau à
  // chaque appel, que zustand prend pour un changement (boucle de rendus, fenêtre vide)
  const monitorInfo = useMonitor((s) => s.info);
  const findings = monitorInfo?.findings ?? NO_FINDINGS;
  const lastRun = monitorInfo?.lastRun ?? {};
  const monitoring = monitorInfo?.settings.monitoring ?? false;
  const vtItems = useVirusTotal((s) => s.items);
  const startupProblems = useApp((s) => s.startupProblems);

  const find = (check: Finding["check"]) => findings.find((f) => f.check === check);
  const out: Record<string, ToolStatus> = {};

  // Outils de Mole : rien ne marche sans lui
  if (mole?.state === "missing") {
    for (const c of manifest?.commands ?? []) {
      if (c.argv.length > 0) out[c.id] = { text: tr("Mole n'est pas installé"), level: "warn" };
    }
  }

  if (security) {
    const sec = summarize(security.checks);
    const macos = find("macos");
    out.security = sec.problems > 0
      ? { text: sec.problems === 1 ? tr("1 point à vérifier") : tr("{{0}} points à vérifier", sec.problems), level: sec.overall === "bad" ? "danger" : "warn", alert: true }
      : macos
        ? { text: macos.count > 1 ? tr("{{0}} mises à jour de macOS", macos.count) : tr("1 mise à jour de macOS"), level: "warn", alert: true }
        : { text: tr("Tout est au vert"), level: "ok" };
  }

  const brew = find("homebrew");
  if (brew) out.homebrew = { text: brew.count > 1 ? tr("{{0}} mises à jour", brew.count) : tr("1 mise à jour"), level: "warn", alert: true };
  else if (monitoring && lastRun.homebrew) out.homebrew = { text: tr("À jour"), level: "ok" };

  const launch = find("launchItems");
  if (launch) out.startup = { text: launch.count > 1 ? tr("{{0}} nouveaux éléments", launch.count) : tr("1 nouvel élément"), level: "warn", alert: true };
  else if (startupProblems) out.startup = { text: startupProblems > 1 ? tr("{{0}} éléments à vérifier", startupProblems) : tr("1 élément à vérifier"), level: "warn", alert: true };
  else if (startupProblems === 0) out.startup = { text: tr("Rien à vérifier"), level: "ok" };

  const cleanup = find("cleanup");
  if (cleanup && mole?.state !== "missing") out.clean = { text: tr("{{0}} récupérables", fmt.bytes(cleanup.bytes)), level: "warn", alert: true };

  const disk = find("disk");
  if (disk) out.analyze = { text: tr("{{0}} libres", fmt.bytes(disk.bytes)), level: "warn", alert: true };

  if (mole?.state === "installed") {
    const newer = moleUpdate(mole, latest);
    out.update = newer
      ? { text: tr("Mole {{0}} disponible", newer), level: "warn", alert: true }
      : { text: latest ? tr("Mole {{0}} · à jour", mole.version ?? "?") : tr("Mole {{0}}", mole.version ?? "?"), level: latest ? "ok" : "muted" };
  }

  const checked = vtItems.filter((i) => i.state === "found" && i.report);
  const detected = checked.filter((i) => i.report!.stats.malicious > 0).length;
  if (detected > 0) out.virustotal = { text: detected > 1 ? tr("{{0}} fichiers détectés", detected) : tr("1 fichier détecté"), level: "danger", alert: true };
  else if (checked.length > 0) out.virustotal = { text: checked.length > 1 ? tr("{{0}} fichiers sains", checked.length) : tr("1 fichier sain"), level: "ok" };

  return out;
}

/** Pastille d'une section : un de ses outils demande ton attention. */
export function useSectionAlerts(): Set<string> {
  const statuses = useToolStatuses();
  const manifest = useApp((s) => s.manifest);
  const alerts = new Set<string>();
  for (const c of manifest?.commands ?? []) {
    if (statuses[c.id]?.alert && !c.hidden) alerts.add(c.category);
  }
  return alerts;
}

/**
 * États lus à l'ouverture d'une page de section (Touch ID, complétion, dernière opération de
 * Mole) : quelques fichiers lus, relus quand une commande lancée se termine.
 */
export function usePageStatuses(categoryId: string): Record<string, ToolStatus> {
  const { tr } = useTr();
  const installed = useApp((s) => s.mole?.state === "installed");
  const running = useSession((s) => s.running);
  const [touchid, setTouchid] = useState<boolean | null>(null);
  const [completion, setCompletion] = useState<CompletionStatus | null>(null);
  const [lastOp, setLastOp] = useState<Date | null | undefined>(undefined);
  const [reads, setReads] = useState(0);
  const wasRunning = useRef(running);

  useEffect(() => {
    if (wasRunning.current && !running) setReads((n) => n + 1);
    wasRunning.current = running;
  }, [running]);

  useEffect(() => {
    if (categoryId === "settings") {
      ipc.moleTouchidStatus().then(setTouchid).catch(() => {});
      ipc.moleCompletionStatus().then(setCompletion).catch(() => {});
    }
    if (categoryId === "apps") {
      invoke<LaunchItem[]>("launch_items_list").then((list) => useApp.setState({ startupProblems: countProblems(list) })).catch(() => {});
    }
    if (categoryId === "system" && installed) {
      invoke<MoleHistory>("mole_history", { limit: 1 })
        .then((h) => setLastOp(parseMoleDate(h.sessions?.[0]?.started_at)))
        .catch(() => setLastOp(null));
    }
  }, [categoryId, installed, reads]);

  // Système : mesures de mo status (comme l'accueil), seulement tant que la page est affichée
  const { latest: live } = useMoleStatus(categoryId === "system" && installed);

  const out: Record<string, ToolStatus> = {};
  if (live?.health_score != null) {
    const score = live.health_score;
    out.status = { text: tr("Santé {{0}} · processeur {{1}}", fmt.integer(score), fmt.percent(live.cpu?.usage)), level: score >= 80 ? "ok" : score >= 50 ? "warn" : "danger" };
  }
  const root = live?.disks?.find((d) => d.mount === "/");
  if (root?.total != null && root.used != null) {
    const free = root.total - root.used;
    out.analyze = { text: tr("{{0}} libres", fmt.bytes(free)), level: (root.used_percent ?? 0) >= 90 ? "warn" : "muted" };
  }
  if (touchid !== null) out.touchid = touchid ? { text: tr("Activé"), level: "ok" } : { text: tr("Désactivé"), level: "muted" };
  if (completion) {
    const on = completion.loginShell ? completion.shells.includes(completion.loginShell) : completion.shells.length > 0;
    out.completion = on ? { text: tr("Installée ({{0}})", completion.shells.join(", ")), level: "ok" } : { text: tr("Non installée"), level: "muted" };
  }
  if (lastOp !== undefined) {
    out.history = lastOp ? { text: tr("Dernière opération : {{0}}", fmt.relativeDay(lastOp)), level: "muted" } : { text: tr("Aucune opération"), level: "muted" };
  }
  return out;
}
