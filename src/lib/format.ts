// Mises en forme partagées (portage de Formatting.swift), dans la langue de l'interface.
import i18next from "../i18n";

const locale = () => (i18next.language === "en" ? "en-US" : "fr-FR");
const dash = "—";

/** Octets en unités décimales, comme le Finder (1 Go = 10⁹ octets). */
export function bytes(value?: number | null): string {
  if (value == null || Number.isNaN(value)) return dash;
  const units = i18next.language === "en" ? ["bytes", "KB", "MB", "GB", "TB"] : ["octets", "Ko", "Mo", "Go", "To"];
  let v = value, i = 0;
  while (Math.abs(v) >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  const digits = i === 0 || v >= 100 ? 0 : 1;
  return `${v.toLocaleString(locale(), { maximumFractionDigits: digits })} ${units[i]}`;
}

export function percent(value?: number | null): string {
  if (value == null) return dash;
  return `${Math.round(value).toLocaleString(locale())} %`;
}

export function number(value?: number | null, decimals = 1): string {
  if (value == null) return dash;
  return value.toLocaleString(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function integer(value?: number | null): string {
  return value == null ? dash : Math.round(value).toLocaleString(locale());
}

export function dateTime(value?: Date | null): string {
  if (!value) return dash;
  return value.toLocaleString(locale(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** « 1 h 05 min », « 42 s », « < 1 s » */
export function duration(seconds?: number | null): string {
  if (seconds == null || seconds < 0) return dash;
  if (seconds < 1) return "< 1 s";
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = Math.round(seconds % 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

/** « 14:10 » aujourd'hui, « hier », « lundi » dans la semaine, sinon « 18 nov. » */
export function relativeDay(value?: Date | null): string {
  if (!value) return dash;
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(value)) / 86_400_000);
  if (days === 0) return value.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return i18next.language === "en" ? "yesterday" : "hier";
  if (days > 1 && days < 7) return value.toLocaleDateString(locale(), { weekday: "long" });
  return value.toLocaleDateString(locale(), { day: "numeric", month: "short" });
}

/** Couleur d'un niveau de remplissage, comme LevelBar.swift. */
export function levelColor(fraction: number): string {
  if (fraction < 0.7) return "var(--level-ok)";
  if (fraction < 0.9) return "var(--level-warn)";
  return "var(--level-high)";
}

/** Couleur du score de santé : vert dès 80, orange dès 50, rouge en dessous. */
export function healthColor(score?: number | null): string {
  if (score == null) return "var(--track)";
  if (score >= 80) return "var(--level-ok)";
  if (score >= 50) return "var(--level-warn)";
  return "var(--level-high)";
}
