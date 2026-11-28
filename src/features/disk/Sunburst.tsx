import type { TreeNode } from "./api";
import { colorOf } from "./api";
import * as fmt from "../../lib/format";

type Props = {
  node: TreeNode;
  selectedId: string | null;
  hoveredId: string | null;
  onHover: (node: TreeNode | null) => void;
  onSelect: (node: TreeNode) => void;
  onOpen: (node: TreeNode) => void;
  onUp: (() => void) | null;
  centerLabel: string;
  upLabel: string;
};

const C = 300;
const P = (r: number, a: number) => `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`;
function arc(r0: number, r1: number, a0: number, a1: number) {
  // Un anneau complet ne se dessine pas avec un seul arc : on s'arrête juste avant le tour
  const end = a1 - a0 >= Math.PI * 2 ? a0 + Math.PI * 2 - 0.0001 : a1;
  const large = end - a0 > Math.PI ? 1 : 0;
  return `M${P(r1, a0)} A${r1} ${r1} 0 ${large} 1 ${P(r1, end)} L${P(r0, end)} A${r0} ${r0} 0 ${large} 0 ${P(r0, a0)} Z`;
}

/** Anneaux concentriques : le dossier au centre, ses enfants, puis leurs enfants. */
export function Sunburst({ node, selectedId, hoveredId, onHover, onSelect, onOpen, onUp, centerLabel, upLabel }: Props) {
  const total = Math.max(node.size, 1);
  const segments: { child: TreeNode; color: string; d: string; opacity: number; ring: number; mid: number; span: number }[] = [];
  let a = 0;
  node.children.forEach((child, index) => {
    const span = (child.size / total) * Math.PI * 2;
    const color = colorOf(child, index);
    segments.push({ child, color, d: arc(110, 196, a, a + span), opacity: 1, ring: 1, mid: a + span / 2, span });
    let b = a;
    child.children.forEach((grand, gi) => {
      const sp = (grand.size / total) * Math.PI * 2;
      if (sp > 0.004) segments.push({ child: grand, color, d: arc(200, 280, b, b + sp), opacity: Math.max(0.3, 0.7 - gi * 0.06), ring: 2, mid: b + sp / 2, span: sp });
      b += sp;
    });
    a += span;
  });

  const focus = segments.find((s) => s.child.id === hoveredId)?.child;
  return (
    <svg viewBox="0 0 600 600" className="sunburst" role="img" aria-label={centerLabel} onMouseLeave={() => onHover(null)}>
      {segments.map((s) => {
        const selected = s.child.id === selectedId;
        const dimmed = hoveredId !== null && s.child.id !== hoveredId;
        return (
          <path
            key={s.child.id}
            d={selected && s.ring === 2 ? arc(200, 292, s.mid - s.span / 2, s.mid + s.span / 2) : s.d}
            fill={s.color}
            fillOpacity={dimmed ? s.opacity * 0.55 : s.opacity}
            stroke="var(--surface)"
            strokeWidth={selected ? 3 : 1.5}
            className="segment"
            onMouseEnter={() => onHover(s.child)}
            onClick={() => onSelect(s.child)}
            onDoubleClick={() => s.child.isDir && !s.child.group && onOpen(s.child)}
          >
            <title>{`${s.child.name} — ${fmt.bytes(s.child.size)}`}</title>
          </path>
        );
      })}
      {segments.filter((s) => s.ring === 1 && s.span > 0.32).map((s) => (
        <text key={`l${s.child.id}`} x={C + 153 * Math.sin(s.mid)} y={C - 153 * Math.cos(s.mid) + 4} textAnchor="middle" className="segment-label">
          {s.child.name.length > 14 ? s.child.name.slice(0, 13) + "…" : s.child.name}
        </text>
      ))}
      <circle cx={C} cy={C} r={104} className={`sunburst-center ${onUp ? "can-go-up" : ""}`} onClick={() => onUp?.()}>
        {onUp && <title>{upLabel}</title>}
      </circle>
      <text x={C} y={C - 8} textAnchor="middle" className="center-size">{fmt.bytes(focus?.size ?? node.size)}</text>
      <text x={C} y={C + 18} textAnchor="middle" className="center-name">
        {(() => { const n = focus?.name ?? centerLabel; return n.length > 22 ? n.slice(0, 21) + "…" : n; })()}
      </text>
      {onUp && !focus && <text x={C} y={C + 40} textAnchor="middle" className="center-hint">↑ {upLabel}</text>}
    </svg>
  );
}
