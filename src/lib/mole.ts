// Sorties JSON de Mole (portage de MoleModels.swift). Clés en snake_case, comme Mole les écrit.
// Presque tout est facultatif : si Mole ajoute, renomme ou retire un champ, rien ne casse.

export type MoleStatus = {
  collected_at?: string;
  host?: string;
  uptime?: string;
  procs?: number;
  hardware?: { model?: string; cpu_model?: string; total_ram?: string; disk_size?: string; os_version?: string };
  health_score?: number;
  health_score_msg?: string;
  cpu?: {
    usage?: number; per_core?: number[]; load1?: number; load5?: number; load15?: number;
    core_count?: number; logical_cpu?: number; p_core_count?: number; e_core_count?: number;
  };
  gpu?: { name?: string; usage?: number; core_count?: number }[];
  memory?: {
    used?: number; total?: number; available?: number; used_percent?: number;
    swap_used?: number; swap_total?: number; cached?: number; pressure?: string;
  };
  disks?: {
    mount: string; device?: string; used?: number; total?: number; used_percent?: number;
    fstype?: string; external?: boolean; smart_status?: string; purgeable?: number;
  }[];
  trash_size?: number;
  network?: { name: string; rx_rate_mbs?: number; tx_rate_mbs?: number; ip?: string }[];
  proxy?: { enabled?: boolean; type?: string; host?: string };
  batteries?: { percent?: number; status?: string; time_left?: string; health?: string; cycle_count?: number; capacity?: number }[];
  thermal?: { cpu_temp?: number; gpu_temp?: number; battery_temp?: number; system_power?: number };
  top_processes?: { pid: number; name?: string; command?: string; cpu?: number; memory?: number; memory_bytes?: number }[];
};

export type MoleSession = {
  command: string;
  run_id?: string;
  started_at?: string;
  ended_at?: string;
  items?: number;
  /** Taille formatée par Mole, ex. « 1.2GB ». */
  size?: string;
  failed_tasks?: number;
  actions?: { removed?: number; trashed?: number; skipped?: number; failed?: number; rebuilt?: number; other?: number };
};

export type MoleDeletion = { timestamp: string; mode?: string; status?: string; size_kb?: number; path: string };

export type MoleHistory = {
  logs?: { operations?: string; deletions?: string };
  sessions?: MoleSession[];
  deletions?: MoleDeletion[];
};

/**
 * Mole écrit ses dates de trois façons :
 *   status    : 2026-11-06T14:12:52.049951+01:00  (microsecondes)
 *   deletions : 2026-11-05T16:22:14+0100          (décalage sans « : »)
 *   sessions  : 2026-11-06 14:10:50               (heure locale, sans fuseau)
 */
export function parseMoleDate(text?: string | null): Date | null {
  if (!text) return null;
  let s = text.trim();
  s = s.replace(/(\.\d{3})\d+/, "$1");                 // microsecondes → millisecondes
  s = s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");        // +0100 → +01:00
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) s = s.replace(" ", "T"); // heure locale
  const date = new Date(s);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Mole note « clean-dry-run » pour `mo clean --dry-run` : on rétablit la vraie commande. */
export function sessionCommand(session: MoleSession): string {
  return "mo " + session.command.replace(/-dry-run$/, " --dry-run");
}

export function sessionDuration(session: MoleSession): number | null {
  const start = parseMoleDate(session.started_at), end = parseMoleDate(session.ended_at);
  return start && end ? (end.getTime() - start.getTime()) / 1000 : null;
}
