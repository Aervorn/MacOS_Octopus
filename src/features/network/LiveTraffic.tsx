import { useEffect, useRef, useState } from "react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import { useMoleStatus } from "../../lib/useMoleStatus";
import { AreaChart } from "../../ui/AreaChart";
import { Card } from "../../ui/Card";

type History = Record<string, { rx: number[]; tx: number[] }>;
const MAX = 60;

/** Débit de chaque interface en direct (mesures de mo status, toutes les 2 secondes). */
export function LiveTraffic() {
  const { tr } = useTr();
  const { latest } = useMoleStatus(true);
  const [history, setHistory] = useState<History>({});
  const last = useRef<unknown>(null);

  useEffect(() => {
    if (!latest || latest === last.current) return;
    last.current = latest;
    setHistory((h) => {
      const next: History = {};
      for (const n of latest.network ?? []) {
        if (!n.ip) continue;
        const prev = h[n.name] ?? { rx: [], tx: [] };
        next[n.name] = { rx: [...prev.rx, n.rx_rate_mbs ?? 0].slice(-MAX), tx: [...prev.tx, n.tx_rate_mbs ?? 0].slice(-MAX) };
      }
      return next;
    });
  }, [latest]);

  const names = Object.keys(history);
  return (
    <Card title={tr("Débit en direct")}>
      {names.length === 0 && <p className="muted"><span className="spinner dark" /> {tr("Mesure en cours…")}</p>}
      {names.map((name) => {
        const { rx, tx } = history[name];
        const peak = Math.max(0.1, ...rx, ...tx);
        const ip = latest?.network?.find((n) => n.name === name)?.ip;
        return (
          <div key={name} className="traffic-row">
            <div className="value-row">
              <span><span className="mono">{name}</span>{ip && <span className="muted small"> · {ip}</span>}</span>
              <span className="value mono small">↓ {fmt.number(rx[rx.length - 1], 2)} · ↑ {fmt.number(tx[tx.length - 1], 2)} {tr("Mo/s")}</span>
            </div>
            <AreaChart values={rx} second={tx} max={peak} height={names.length === 1 ? 130 : 64} color="var(--accent)" secondColor="var(--text-muted)" label={name}
              valueText={`↓ ${fmt.number(rx[rx.length - 1], 2)} ↑ ${fmt.number(tx[tx.length - 1], 2)} ${tr("Mo/s")}`} />
          </div>
        );
      })}
      {names.length > 0 && <span className="muted small">{tr("Trait plein : réception · pointillés : envoi")}</span>}
    </Card>
  );
}
