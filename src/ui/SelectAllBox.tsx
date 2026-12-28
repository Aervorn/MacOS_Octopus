import { useEffect, useRef } from "react";
import { useTr } from "../i18n";

/** Case « tout cocher / tout décocher » d'une liste ; un tiret quand seule une partie est cochée. */
export function SelectAllBox({ all, some, onToggle }: { all: boolean; some: boolean; onToggle: () => void }) {
  const { tr } = useTr();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !all; }, [some, all]);
  const label = all ? tr("Tout désélectionner") : tr("Tout sélectionner");
  return <input ref={ref} type="checkbox" checked={all} onChange={onToggle} title={all ? label : `${label} (⌘A)`} aria-label={label} />;
}
