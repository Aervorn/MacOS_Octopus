// Champs de texte : sans ces attributs, WebKit applique les réglages de macOS « Mettre
// automatiquement les mots en majuscule » et la correction automatique, gênants dans une
// recherche, un nom d'hôte ou un chemin. Un champ qui fixe déjà l'un d'eux garde sa valeur.

const ATTRIBUTES: [string, string][] = [["autocapitalize", "off"], ["autocorrect", "off"], ["spellcheck", "false"]];
const TEXT_TYPES = new Set(["", "text", "search", "url", "email", "password"]);

function prepare(el: Element) {
  const isText = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type));
  if (!isText) return;
  for (const [name, value] of ATTRIBUTES) {
    if (!el.hasAttribute(name)) el.setAttribute(name, value);
  }
}

function prepareTree(root: Element) {
  prepare(root);
  root.querySelectorAll("input, textarea").forEach(prepare);
}

/** Règle les champs existants et ceux que React ajoute ensuite. */
export function startTextInputDefaults() {
  prepareTree(document.body);
  new MutationObserver((mutations) => {
    for (const m of mutations) m.addedNodes.forEach((n) => { if (n instanceof Element) prepareTree(n); });
  }).observe(document.body, { childList: true, subtree: true });
  // Filet de sécurité : un champ qui aurait échappé à l'observateur
  document.addEventListener("focusin", (e) => { if (e.target instanceof Element) prepare(e.target); }, true);
}
