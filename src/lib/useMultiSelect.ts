import { useEffect, useRef, type ChangeEvent, type Dispatch, type SetStateAction } from "react";

type Selection = Set<string>;

/** Champ où ⌘A doit garder son sens habituel (sélectionner le texte). Le terminal utilise un textarea. */
function isTextField(target: EventTarget | null) {
  return target instanceof HTMLTextAreaElement
    || (target instanceof HTMLInputElement && target.type !== "checkbox" && target.type !== "radio")
    || (target instanceof HTMLElement && target.isContentEditable);
}

/** Maj était-elle enfoncée ? Le « change » d'une case à cocher vient d'un clic, qui porte l'information. */
export const withShift = (e: ChangeEvent<HTMLInputElement>) => (e.nativeEvent as MouseEvent).shiftKey === true;

/**
 * Sélection multiple d'une liste à cocher : clic, Maj+clic pour une plage, ⌘A pour tout.
 * `ids` : les lignes affichées, dans l'ordre de l'écran (une ligne filtrée n'est jamais prise dans une plage).
 */
export function useMultiSelect(ids: string[], selected: Selection, setSelected: Dispatch<SetStateAction<Selection>>) {
  /** Dernière ligne cliquée sans Maj : départ de la plage */
  const anchor = useRef<string | null>(null);
  const allSelected = ids.length > 0 && ids.every((id) => selected.has(id));
  const selectAll = () => setSelected(new Set(ids));
  const toggleAll = () => (allSelected ? setSelected(new Set()) : selectAll());

  const pick = (id: string, shift: boolean) => {
    const start = anchor.current;
    // Sélection vidée entre-temps (« Exclure », désinstallation…) : l'ancien départ ne compte plus
    const from = shift && start !== null && start !== id && selected.size > 0 ? ids.indexOf(start) : -1;
    const to = ids.indexOf(id);
    if (from >= 0 && to >= 0) {
      // Toute la plage prend l'état de la ligne de départ : cochée ou décochée
      const check = selected.has(start!);
      const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelected((s) => { const n = new Set(s); for (const x of range) { if (check) n.add(x); else n.delete(x); } return n; });
      return;
    }
    anchor.current = id;
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };

  // ⌘A (e.key et non e.code : en AZERTY, le A n'est pas à la même place). Rebranché à chaque rendu
  // pour viser la liste affichée.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || e.key.toLowerCase() !== "a") return;
      if (ids.length === 0 || isTextField(e.target) || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      selectAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return { pick, toggleAll, allSelected, someSelected: ids.some((id) => selected.has(id)) };
}
