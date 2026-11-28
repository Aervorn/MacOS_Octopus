import { useEffect, useRef, useState } from "react";
import type { TreeNode } from "./api";
import { colorOf } from "./api";
import * as fmt from "../../lib/format";

type Box<T> = { item: T; x: number; y: number; w: number; h: number };

/** Disposition « squarified » : des rectangles aussi carrés que possible, du plus gros au plus petit. */
export function squarify<T extends { size: number }>(items: T[], x: number, y: number, w: number, h: number): Box<T>[] {
  const out: Box<T>[] = [];
  const total = items.reduce((n, i) => n + i.size, 0);
  if (total <= 0 || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  let rest = items.filter((i) => i.size > 0).map((item) => ({ item, area: item.size * scale }));
  const worst = (row: { area: number }[], side: number) => {
    const s = row.reduce((n, r) => n + r.area, 0);
    const max = Math.max(...row.map((r) => r.area)), min = Math.min(...row.map((r) => r.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  while (rest.length > 0) {
    const side = Math.min(w, h);
    let row = [rest[0]];
    let best = worst(row, side);
    for (let i = 1; i < rest.length; i++) {
      const next = [...row, rest[i]];
      const value = worst(next, side);
      if (value > best) break;
      row = next;
      best = value;
    }
    const rowArea = row.reduce((n, r) => n + r.area, 0);
    if (w >= h) {
      const colW = rowArea / h;
      let yy = y;
      for (const r of row) { const hh = r.area / colW; out.push({ item: r.item, x, y: yy, w: colW, h: hh }); yy += hh; }
      x += colW; w -= colW;
    } else {
      const rowH = rowArea / w;
      let xx = x;
      for (const r of row) { const ww = r.area / rowH; out.push({ item: r.item, x: xx, y, w: ww, h: rowH }); xx += ww; }
      y += rowH; h -= rowH;
    }
    rest = rest.slice(row.length);
  }
  return out;
}

type Props = {
  node: TreeNode;
  selectedId: string | null;
  onSelect: (node: TreeNode) => void;
  onOpen: (node: TreeNode) => void;
  groupName: (node: TreeNode) => string;
};

const HEADER = 26;

/** Rectangles imbriqués : enfants du dossier, puis leurs enfants dans chaque rectangle. */
export function Treemap({ node, selectedId, onSelect, onOpen, groupName }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);

  const boxes = squarify(node.children, 0, 0, size.w, size.h);
  return (
    <div className="treemap" ref={host}>
      {boxes.map(({ item, x, y, w, h }) => {
        const index = node.children.indexOf(item);
        const color = colorOf(item, index);
        const kids = w > 60 && h > HEADER + 30 ? squarify(item.children, 0, 0, w - 8, h - HEADER - 4) : [];
        return (
          <div key={item.id} className={`tm-box ${item.id === selectedId ? "selected" : ""}`}
            style={{ left: x, top: y, width: w, height: h, "--c": color } as React.CSSProperties}
            onClick={(e) => { e.stopPropagation(); onSelect(item); }}
            onDoubleClick={() => item.isDir && !item.group && onOpen(item)}
            title={`${item.name} — ${fmt.bytes(item.size)}`}>
            {w > 50 && h > 20 && (
              <div className="tm-head"><span>{item.group ? groupName(item) : item.name}</span><span>{fmt.bytes(item.size)}</span></div>
            )}
            <div className="tm-kids">
              {kids.map((k) => (
                <div key={k.item.id} className={`tm-kid ${k.item.id === selectedId ? "selected" : ""}`}
                  style={{ left: k.x, top: k.y, width: k.w, height: k.h }}
                  onClick={(e) => { e.stopPropagation(); onSelect(k.item); }}
                  onDoubleClick={(e) => { e.stopPropagation(); if (k.item.isDir && !k.item.group) onOpen(k.item); }}
                  title={`${k.item.name} — ${fmt.bytes(k.item.size)}`}>
                  {k.w > 70 && k.h > 34 && (<><span className="tm-kid-name">{k.item.group ? groupName(k.item) : k.item.name}</span><span className="tm-kid-size">{fmt.bytes(k.item.size)}</span></>)}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
