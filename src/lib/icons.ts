// Icônes d'apps et de types de fichiers, rendues par AppKit côté Rust (data URL PNG).
// Demandées par lots et gardées en mémoire : la même app revient dans beaucoup de lignes.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

const cache = new Map<string, string | null>();

/** Icône d'un fichier ou d'une app */
export const fileIcon = (path: string) => `file:${path}`;
/** Icône d'un type de fichier (identifiant UTType) */
export const typeIcon = (identifier: string) => `type:${identifier}`;

/**
 * Icônes des sources demandées, à `points` points (rendues en 2× pour le Retina).
 * Les icônes arrivent après le premier rendu : la page affiche une icône générique en attendant.
 */
export function useIcons(sources: string[], points = 20): Map<string, string | null> {
  const pixels = points * 2;
  const [, setVersion] = useState(0);
  const key = sources.join("\n");
  useEffect(() => {
    const missing = [...new Set(sources)].filter((s) => !cache.has(`${pixels}|${s}`));
    if (missing.length === 0) return;
    let alive = true;
    // Par lots de 60 : les premières lignes s'affichent vite
    (async () => {
      for (let i = 0; i < missing.length && alive; i += 60) {
        const batch = missing.slice(i, i + 60);
        try {
          const found = await invoke<Record<string, string | null>>("icons", { sources: batch, pixels });
          for (const s of batch) cache.set(`${pixels}|${s}`, found[s] ?? null);
        } catch {
          for (const s of batch) cache.set(`${pixels}|${s}`, null);
        }
        if (alive) setVersion((v) => v + 1);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pixels]);
  const result = new Map<string, string | null>();
  for (const s of sources) result.set(s, cache.get(`${pixels}|${s}`) ?? null);
  return result;
}
