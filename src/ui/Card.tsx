import type { ReactNode } from "react";

/** Carte encadrée avec titre (DashboardCard en Swift). */
export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title && <h2 className="card-title">{title}</h2>}
      {children}
    </section>
  );
}

/** Ligne libellé / valeur (ValueRow en Swift). */
export function ValueRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="value-row"><span>{label}</span><span className="value">{value}</span></div>
  );
}

/** Barre de niveau (LevelBar en Swift). */
export function LevelBar({ fraction, color }: { fraction: number; color: string }) {
  return (
    <div className="level-bar"><div style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, background: color }} /></div>
  );
}

export function ErrorBanner({ message, onRetry, retryLabel }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div className="error-banner" role="alert">
      <span>{message}</span>
      {onRetry && <button className="button small" onClick={onRetry}>{retryLabel}</button>}
    </div>
  );
}

/** Boutons en bas d'une carte (raccourcis vers d'autres outils…). */
export function CardActions({ children }: { children: ReactNode }) {
  return <div className="card-actions">{children}</div>;
}
