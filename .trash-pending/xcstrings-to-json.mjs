#!/usr/bin/env node
// Convertit les catalogues de l'app Swift (Localizable.xcstrings, Commands.xcstrings) en
// src/locales/en.generated.json pour i18next : clé française → texte anglais.
//
// Les spécificateurs de format Swift (%@, %lld, %1$@…) deviennent {{0}}, {{1}}… dans la clé
// ET dans la traduction, dans l'ordre des arguments. Usage : npm run i18n
//
// Les nouveaux textes propres à l'app Tauri vont dans src/locales/en.json (écrit à la main) :
// ce fichier-ci est régénéré et ne doit pas être modifié.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sources = ["Octopus/Resources/Localizable.xcstrings", "Octopus/Resources/Commands.xcstrings"];

/** %@ %d %lld %f %1$@ %2$lld… → {{0}} {{1}}… (les positions explicites sont respectées) */
function convert(text) {
  let next = 0;
  return text
    .replace(/%%/g, "\u0000")
    .replace(/%(?:(\d+)\$)?(?:ll|l|h)?[@dDuUxXfFeEgGcsS]/g, (_, position) => {
      const index = position ? Number(position) - 1 : next++;
      return `{{${index}}}`;
    })
    .replace(/\u0000/g, "%");
}

const out = {};
let missing = 0;
for (const source of sources) {
  const catalog = JSON.parse(readFileSync(join(root, source), "utf8"));
  for (const [key, entry] of Object.entries(catalog.strings)) {
    if (!key.trim()) continue;
    const unit = entry.localizations?.en?.stringUnit;
    if (!unit?.value) {
      missing++;
      continue;
    }
    out[convert(key)] = convert(unit.value);
  }
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b, "fr")));
writeFileSync(join(root, "src/locales/en.generated.json"), JSON.stringify(sorted, null, 2) + "\n");
console.log(`${Object.keys(sorted).length} traductions écrites, ${missing} sans anglais (gardées en français).`);
