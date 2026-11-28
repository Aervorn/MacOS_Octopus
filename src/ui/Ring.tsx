// Anneau de valeur (santé, CPU, mémoire…), comme sur les maquettes « Fusion ».

type Props = {
  /** Remplissage de 0 à 1 ; `null` = valeur inconnue (anneau vide). */
  fraction: number | null;
  size?: number;
  thickness?: number;
  color?: string;
  /** Texte au centre (« 92 », « 57 % »). */
  value: string;
  caption?: string;
  label: string;
};

export function Ring({ fraction, size = 72, thickness = 7, color = "var(--accent)", value, caption, label }: Props) {
  const radius = (size - thickness) / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const filled = fraction === null ? 0 : Math.max(0, Math.min(1, fraction)) * circumference;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} : ${value}`}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--track)" strokeWidth={thickness} />
        {filled > 0 && (
          <circle
            cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={thickness}
            strokeLinecap="round" strokeDasharray={`${filled} ${circumference}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <div className="ring-center">
        <span className="ring-value" style={{ fontSize: Math.round(size * 0.21) }}>{value}</span>
        {caption && <span className="ring-caption">{caption}</span>}
      </div>
    </div>
  );
}
