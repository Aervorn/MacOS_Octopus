// Petit graphique d'historique (0–100 %), ligne + aire, comme les cartes d'état en Swift.

/**
 * Courbe d'historique. Par défaut en pourcentage (0 à 100) ; `max` donne une autre échelle
 * (débits…), `second` ajoute une deuxième courbe sans remplissage (envoi, en plus de la réception).
 */
export function AreaChart({ values, color, height = 70, label, max = 100, second, secondColor, valueText }: {
  values: number[]; color: string; height?: number; label: string; max?: number; second?: number[]; secondColor?: string; valueText?: string;
}) {
  const width = 300;
  if (values.length < 2) return <div className="area-chart empty" style={{ height }} aria-hidden="true" />;
  const step = width / (values.length - 1);
  const top = max > 0 ? max : 1;
  const y = (v: number) => height - (Math.max(0, Math.min(top, v)) / top) * (height - 4) - 2;
  const path = (list: number[]) => list.map((v, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const line = path(values);
  const area = `${line} L${width} ${height} L0 ${height} Z`;
  return (
    <svg className="area-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ height }} role="img"
      aria-label={`${label} : ${valueText ?? `${Math.round(values[values.length - 1])} %`}`}>
      {[0, top / 2, top].map((g) => <line key={g} x1="0" x2={width} y1={y(g)} y2={y(g)} className="grid" />)}
      <path d={area} fill={color} fillOpacity="0.15" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      {second && second.length === values.length && (
        <path d={path(second)} fill="none" stroke={secondColor ?? color} strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/** Barres verticales (charge par cœur). */
export function BarStrip({ values, colorFor, height = 36, label }: { values: number[]; colorFor: (v: number) => string; height?: number; label: string }) {
  return (
    <div className="bar-strip" style={{ height }} role="img" aria-label={label}>
      {values.map((v, i) => (
        <div key={i} style={{ height: `${Math.max(2, Math.min(100, v))}%`, background: colorFor(v / 100) }} />
      ))}
    </div>
  );
}
