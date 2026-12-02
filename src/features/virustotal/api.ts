// VirusTotal : types renvoyés par le Rust et file de vérification (un fichier à la fois).
import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Stats = { malicious: number; suspicious: number; undetected: number; harmless: number; unsupported: number; failed: number };
export type Engine = { name: string; category: string; result: string | null };
export type Report = {
  sha256: string; name: string | null; typeDescription: string | null; size: number | null;
  lastAnalysis: number | null; firstSeen: number | null; timesSubmitted: number | null; reputation: number | null;
  tags: string[]; stats: Stats; engines: Engine[];
};
type Hashed = { path: string; file: string; size: number; sha256: string };
type Lookup = { kind: "found"; report: Report } | { kind: "unknown" };
type AnalysisState = { status: string; sha256: string | null; done: number; malicious: number };
type UploadEvent = { kind: "waiting"; seconds: number } | { kind: "progress"; progress: UploadProgress };
export type Quota = { used: number; allowed: number };
export type Quotas = { hourly: Quota | null; daily: Quota | null; monthly: Quota | null };
export type UploadProgress = { percent: number; sent: number; total: number; speed: number; eta: number | null };
/** Avancement de l'analyse chez VirusTotal */
export type Scan = { status: string; done: number; malicious: number };

export const vtApi = {
  keySaved: () => invoke<boolean>("vt_key_saved"),
  keySet: (key: string) => invoke<void>("vt_key_set", { key }),
  keyDelete: () => invoke<void>("vt_key_delete"),
  hash: (path: string) => invoke<Hashed>("vt_hash", { path }),
  lookup: (sha256: string) => invoke<Lookup>("vt_lookup", { sha256 }),
  upload: (path: string, job: string, onEvent: (e: UploadEvent) => void) => {
    const channel = new Channel<UploadEvent>();
    channel.onmessage = onEvent;
    return invoke<string>("vt_upload", { path, job, onProgress: channel });
  },
  quotas: () => invoke<Quotas>("vt_quotas"),
  cancel: (job: string) => invoke<void>("vt_cancel", { job }),
  analysis: (id: string) => invoke<AnalysisState>("vt_analysis", { id }),
};

/** Lien vers la page du fichier sur le site de VirusTotal. */
export const permalink = (sha256: string) => `https://www.virustotal.com/gui/file/${sha256}`;

export type ItemState = "hashing" | "waiting" | "checking" | "found" | "unknown" | "uploading" | "analyzing" | "error";

export type Item = {
  id: string;
  /** Ce que l'utilisateur a choisi (une app reste l'app) */
  path: string;
  /** Fichier analysé : l'exécutable principal pour une app */
  file?: string;
  size?: number;
  sha256?: string;
  state: ItemState;
  report?: Report;
  error?: string;
  analysisId?: string;
  /** Attente imposée par la limite de l'API avant l'envoi (ms) */
  waitUntil?: number;
  /** Envoi en cours : pourcentage, vitesse, temps restant */
  progress?: UploadProgress;
  /** Analyse en cours : antivirus qui ont répondu */
  scan?: Scan;
  /** Prochaine interrogation de l'analyse en cours (ms) */
  nextPoll?: number;
  /** Fin de la dernière vérification (ms) */
  checkedAt?: number;
};

/**
 * Rapport encore vide : VirusTotal connaît le fichier (envoyé à l'instant, par Octopus ou une
 * autre app) mais aucun antivirus n'a encore répondu.
 */
const reportPending = (r: Report) => r.engines.length === 0 && r.lastAnalysis == null;

/** Une analyse demande en général une à quelques minutes : chaque interrogation coûte une requête. */
export const POLL_EVERY = 20_000;
const FINISHED: ItemState[] = ["found", "unknown", "error"];

type VtStore = {
  items: Item[];
  add: (paths: string[]) => void;
  remove: (id: string) => void;
  clear: () => void;
  recheck: (id: string) => void;
  upload: (id: string) => void;
};

const patch = (id: string, change: Partial<Item>) =>
  useVirusTotal.setState((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...change } : i)) }));
const find = (id: string) => useVirusTotal.getState().items.find((i) => i.id === id);

export const useVirusTotal = create<VtStore>()(
  persist(
    (set) => ({
      items: [],
      add: (paths) => {
        const now = Date.now();
        const fresh = paths.map((path, n) => ({ id: `${now}-${n}-${path}`, path, state: "hashing" as const }));
        set((s) => ({ items: [...fresh, ...s.items].slice(0, 100) }));
        for (const item of fresh) hashItem(item.id);
      },
      remove: (id) => {
        // Un envoi en cours est arrêté (curl), pas seulement masqué
        if (find(id)?.state === "uploading") vtApi.cancel(id).catch(() => {});
        set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
      },
      clear: () => set((s) => ({ items: s.items.filter((i) => !FINISHED.includes(i.state)) })),
      recheck: (id) => { patch(id, { state: "hashing", error: undefined }); hashItem(id); },
      upload: (id) => { patch(id, { state: "uploading", error: undefined, progress: undefined, scan: undefined, waitUntil: undefined }); pump(); },
    }),
    {
      name: "octopus-virustotal",
      // Seuls les résultats terminés sont gardés : une vérification en cours ne survit pas à un relancement
      partialize: (s) => ({ items: s.items.filter((i) => FINISHED.includes(i.state)).slice(0, 50) }),
    },
  ),
);

/** Empreinte calculée sur le Mac (rien n'est envoyé), puis la vérification passe dans la file. */
async function hashItem(id: string) {
  const item = find(id);
  if (!item) return;
  try {
    const h = await vtApi.hash(item.path);
    patch(id, { file: h.file, size: h.size, sha256: h.sha256, state: "waiting" });
  } catch (e) {
    patch(id, { state: "error", error: String(e), checkedAt: Date.now() });
  }
  pump();
}

let pumping = false;

/**
 * Traite la file un élément à la fois : vérifications, envois, puis suivi des analyses.
 * Le Rust espace déjà les appels de 15 s ; un seul à la fois garde l'ordre d'affichage.
 */
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const items = useVirusTotal.getState().items;
      // Les plus anciens d'abord (la liste affiche les plus récents en haut)
      const next = [...items].reverse().find((i) => i.state === "waiting" || i.state === "uploading")
        ?? [...items].reverse().find((i) => i.state === "analyzing" && (i.nextPoll ?? 0) <= Date.now());
      if (!next) {
        if (!items.some((i) => i.state === "analyzing")) break;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      await step(next);
    }
  } finally {
    pumping = false;
  }
}

async function step(item: Item) {
  const done = (change: Partial<Item>) => patch(item.id, { ...change, checkedAt: Date.now() });
  try {
    if (item.state === "waiting") {
      patch(item.id, { state: "checking" });
      const r = await vtApi.lookup(item.sha256!);
      if (r.kind === "found" && reportPending(r.report)) {
        // Analyse en cours chez VirusTotal : on relit le rapport jusqu'à ce qu'il soit rempli
        patch(item.id, { state: "analyzing", analysisId: undefined, scan: { status: "in-progress", done: 0, malicious: 0 }, nextPoll: Date.now() + POLL_EVERY });
      } else {
        done(r.kind === "found" ? { state: "found", report: r.report } : { state: "unknown", report: undefined });
      }
    } else if (item.state === "uploading") {
      const analysisId = await vtApi.upload(item.path, item.id, (e) => patch(item.id, e.kind === "waiting"
        ? { waitUntil: Date.now() + e.seconds * 1000 }
        : { waitUntil: undefined, progress: e.progress }));
      // Premier état demandé tout de suite (le Rust espace quand même les appels de 15 s) :
      // on ne suppose pas « en file d'attente » sans l'avoir lu chez VirusTotal
      patch(item.id, { state: "analyzing", analysisId, progress: undefined, waitUntil: undefined, scan: undefined, nextPoll: Date.now() });
    } else if (item.state === "analyzing" && !item.analysisId) {
      const r = await vtApi.lookup(item.sha256!);
      if (r.kind === "found" && !reportPending(r.report)) done({ state: "found", report: r.report, scan: undefined });
      else if (r.kind === "unknown") done({ state: "unknown", report: undefined, scan: undefined });
      else patch(item.id, { nextPoll: Date.now() + POLL_EVERY });
    } else if (item.state === "analyzing") {
      const a = await vtApi.analysis(item.analysisId!);
      const scan = { status: a.status, done: a.done, malicious: a.malicious };
      if (a.status === "completed") {
        patch(item.id, { state: "waiting", sha256: a.sha256 ?? item.sha256, scan: undefined });
      } else {
        patch(item.id, { scan, nextPoll: Date.now() + POLL_EVERY });
      }
    }
  } catch (e) {
    // Ligne retirée pendant l'envoi : rien à afficher
    if (!find(item.id)) return;
    done({ state: "error", error: String(e), progress: undefined, scan: undefined });
  }
}

/** Résumé d'un rapport : nombre de détections et d'antivirus qui ont pu lire le fichier. */
export function verdict(stats: Stats) {
  const total = stats.malicious + stats.suspicious + stats.undetected + stats.harmless;
  const level = stats.malicious > 0 ? "danger" : stats.suspicious > 0 ? "warn" : "ok";
  return { total, level } as const;
}
