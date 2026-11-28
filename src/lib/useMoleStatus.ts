// Mesures en direct de `mo status --watch` tant que la vue qui les utilise est affichée.
import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { MoleStatus } from "./mole";

export type Sample = { time: number; cpu: number; memory: number; rx: number; tx: number };
type StatusEvent = { event: "sample"; data: MoleStatus } | { event: "ended" };

/** Historique gardé pour les graphiques : 3 minutes à une mesure toutes les 2 s. */
const MAX_SAMPLES = 90;

export function useMoleStatus(enabled: boolean) {
  const [latest, setLatest] = useState<MoleStatus | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restart, setRestart] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let id: number | null = null;
    let stopped = false;
    const channel = new Channel<StatusEvent>();
    channel.onmessage = (message) => {
      if (stopped) return;
      if (message.event === "sample") {
        const status = message.data;
        setLatest(status);
        setError(null);
        // Débit total de toutes les interfaces, en Mo/s
        const rx = (status.network ?? []).reduce((sum, n) => sum + (n.rx_rate_mbs ?? 0), 0);
        const tx = (status.network ?? []).reduce((sum, n) => sum + (n.tx_rate_mbs ?? 0), 0);
        setSamples((list) => [...list, { time: Date.now(), cpu: status.cpu?.usage ?? 0, memory: status.memory?.used_percent ?? 0, rx, tx }].slice(-MAX_SAMPLES));
      } else {
        setError("mo status s'est arrêté. Relance l'affichage pour réessayer.");
      }
    };
    invoke<number>("mole_status_watch", { onEvent: channel })
      .then((watchId) => { if (stopped) invoke("mole_status_stop", { id: watchId }); else id = watchId; })
      .catch((e) => setError(String(e)));
    return () => {
      stopped = true;
      if (id !== null) invoke("mole_status_stop", { id });
    };
  }, [enabled, restart]);

  return { latest, samples, error, retry: () => { setError(null); setRestart((n) => n + 1); } };
}
