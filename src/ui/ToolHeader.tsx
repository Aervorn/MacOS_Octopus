import type { ReactNode } from "react";
import { SymbolIcon } from "./Icon";

/** En-tête commun des outils : pastille à la couleur de la section, titre, sous-titre. */
export function ToolHeader({ symbol, color, title, subtitle, trailing }: {
  symbol: string; color: string; title: string; subtitle?: string | null; trailing?: ReactNode;
}) {
  return (
    <header className="tool-header">
      <span className="tool-header-icon" style={{ background: `var(--cat-${color}-ink)` }}>
        <SymbolIcon symbol={symbol} size={20} strokeWidth={2.2} />
      </span>
      <div className="tool-header-text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {trailing}
    </header>
  );
}
