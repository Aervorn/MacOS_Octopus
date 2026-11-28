// Textes construits par Rust (struct Text) : clé française + arguments, traduits ici.
import { useTr } from "../i18n";
import i18next from "../i18n";

export type Text = { key: string; args: string[] };

/** « il y a 3 jours (4 nov. 2026) », comme `relative(_:)` dans SecurityChecker.swift. */
export function relativeWithDate(seconds: number): string {
  const locale = i18next.language === "en" ? "en-US" : "fr-FR";
  const date = new Date(seconds * 1000);
  const diff = (date.getTime() - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const [unit, size] = units.find(([, s]) => Math.abs(diff) >= s) ?? ["second", 1];
  const ago = rtf.format(Math.round(diff / size), unit);
  return `${ago} (${date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })})`;
}

export function useText() {
  const { tr } = useTr();
  const arg = (a: string): string => {
    if (a.startsWith("@date:")) return relativeWithDate(Number(a.slice(6)));
    if (a.startsWith("@t:")) return tr(a.slice(3));
    if (a.startsWith("@tl:")) return a.slice(4).split("|").map((k) => tr(k)).join(", ");
    return a;
  };
  const text = (t: Text) => tr(t.key, ...t.args.map(arg));
  const line = (parts: Text[]) => parts.map(text).join("");
  return { text, line };
}
