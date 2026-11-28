// Traductions : les clés sont les textes français, en.json donne le texte anglais.
// Le français n'a pas de fichier : chaque clé se traduit par elle-même.

import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import english from "./locales/en.json";

const en: Record<string, string> = english;
const fr: Record<string, string> = Object.fromEntries(Object.keys(en).map((key) => [key, key]));

export type Language = "fr" | "en";

export function systemLanguage(): Language {
  return navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

i18next.use(initReactI18next).init({
  resources: { fr: { translation: fr }, en: { translation: en } },
  lng: systemLanguage(),
  fallbackLng: "fr",
  // Les clés sont des phrases : « . » et « : » n'y séparent rien
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

/**
 * `tr("Mole {{0}}", version)` : arguments positionnels, comme String(localized:) en Swift.
 */
export function useTr() {
  const { t, i18n } = useTranslation();
  const tr = (key: string, ...args: (string | number)[]) =>
    t(key, Object.fromEntries(args.map((value, index) => [String(index), value])));
  return { tr, language: i18n.language as Language };
}

export default i18next;
