// Textes des pages de section : résumé de chaque section, description détaillée et pastilles
// de chaque outil. Clés de traduction en français (voir src/locales/en.json).

import type { Command } from "../../lib/ipc";
import { hasDryRunDefault } from "../tool/CommandForm";

/** Résumé affiché sous le titre de la page d'une section. */
export const SECTION_SUMMARY: Record<string, string> = {
  cleanup: "Récupère de la place : caches, logs, fichiers temporaires, restes d'apps, artefacts de build, installeurs oubliés et instantanés Time Machine.",
  apps: "Désinstalle proprement, allège les apps universelles, choisis qui ouvre quoi, surveille ce qui démarre avec le Mac et tiens Homebrew à jour.",
  system: "L'état du Mac en direct, ce qui occupe le disque, l'entretien du système et l'historique des opérations de Mole.",
  security: "Les protections de macOS sont-elles actives, une app est-elle digne de confiance, un fichier est-il sain ?",
  tools: "Clés SSH, ports ouverts, réseau et réglages cachés de macOS, réunis au même endroit.",
  settings: "Les réglages de Mole lui-même : Touch ID pour sudo, complétion du shell et mises à jour.",
};

/** Description détaillée de chaque outil. */
export const TOOL_DESCRIPTION: Record<string, string> = {
  clean: "Vide les caches, logs et fichiers temporaires des apps et du système, et les restes d'apps déjà désinstallées. Les chemins protégés ne sont jamais touchés, et l'aperçu montre tout avant de supprimer.",
  purge: "Retrouve dans tes dossiers de projets les dossiers de build qui se reconstruisent : node_modules, target, dist, .venv… Choisis les dossiers racines à scanner ; les projets modifiés ces 7 derniers jours sont laissés de côté par défaut.",
  installer: "Repère les installeurs téléchargés puis oubliés une fois l'app installée : .dmg, .pkg, .iso, .xip et .zip, dans Téléchargements et ailleurs.",
  toolchains: "Les anciennes versions que Mole signale sans y toucher : toolchains Rust, versions de l'Android NDK, archives Xcode et runtimes des simulateurs. Chacune avec sa taille ; celle par défaut et la plus récente sont signalées.",
  snapshots: "Liste les instantanés locaux de Time Machine avec leur date, et permet de les supprimer. Explique aussi l'espace « purgeable » que macOS libère de lui-même.",
  uninstall: "Supprime une app avec tout ce qu'elle laisse derrière elle : préférences, caches, conteneurs, agents de démarrage et fichiers d'assistance. Mole liste chaque fichier avant de supprimer.",
  slim: "Les apps universelles embarquent une version Apple Silicon et une version Intel. Mole retire la seconde pour gagner de la place ; elle revient à chaque mise à jour de l'app.",
  defaultapps: "PDF, images, vidéos, liens web, courriels : vois quelle app s'ouvre pour chaque type, change-la pour un type ou plusieurs d'un coup, et ajoute tes propres extensions.",
  startup: "Services en arrière-plan avec leur signature et leur état, et apps ouvertes à l'ouverture de session. Active, désactive ou mets à la Corbeille, plusieurs à la fois ; les restes d'apps supprimées sont signalés.",
  homebrew: "Mises à jour en un clic, formules et casks avec leur fiche, services et nettoyage. L'onglet Cohérence repère les apps mises à jour sans Homebrew, celles qu'un cask pourrait gérer, et les doublons.",
  status: "Processeur, mémoire, disques, réseau, batterie et processus les plus gourmands, en direct et en graphiques, avec un score de santé du Mac.",
  analyze: "Analyse rapide du Mac ou d'un dossier, en anneaux ou en rectangles à explorer d'un clic, avec les plus gros fichiers, les fichiers anciens et volumineux, et les artefacts de développement.",
  optimize: "Rafraîchit les caches et services du système et lance les tâches d'entretien sans risque, comme le repérage des éléments d'ouverture de session cassés. L'aperçu liste ce qui sera fait.",
  history: "Les opérations récentes de Mole, session par session, avec ce qui a été supprimé et la place libérée.",
  security: "SIP, volume système signé, démarrage sécurisé, Gatekeeper, FileVault, coupe-feu, mises à jour automatiques, XProtect et ses derniers scans, firmware et mises à jour en attente. Dans l'esprit de SilentKnight.",
  inspector: "Qui a signé une app, si Apple l'a notarisée, si elle vient de l'App Store, si elle tourne dans un bac à sable, sa quarantaine et ses droits traduits en clair. Retrait de la quarantaine en un clic.",
  virustotal: "Fait vérifier des fichiers ou des apps par plus de 70 antivirus. Seule l'empreinte est envoyée ; un fichier inconnu peut être envoyé sur demande, avec la progression en direct et le rapport de chaque antivirus.",
  ssh: "Tes clés SSH et celles de l'agent (1Password compris), les hôtes de ~/.ssh/config avec un éditeur en formulaire, les hôtes connus, le test de connexion et l'envoi d'une clé publique.",
  ports: "Quel processus écoute sur quel port, avec son icône et sa ligne de commande ; processus root compris, avec Touch ID, et arrêt d'un processus.",
  network: "Adresses, routeur, DNS et IP publique, Wi-Fi, débit en direct, test de débit, appareils du réseau local, diagnostic (ping, traceroute, DNS) et éditeur du fichier hosts.",
  tweaks: "Options du Finder, des captures d'écran et du Dock d'habitude réservées à defaults write, et quelques actions de maintenance.",
  touchid: "Valide les commandes administrateur (sudo) avec le doigt plutôt qu'avec le mot de passe, dans le Terminal comme dans Octopus.",
  completion: "Ajoute la complétion de mo à ton shell : Tab complète les commandes et leurs options dans le Terminal.",
  update: "Met Mole à jour avec Homebrew s'il a été installé avec, sinon avec mo update. Version de développement ou réinstallation forcée possibles.",
};

export type TagId = "mole" | "native" | "preview" | "deletes" | "appleSilicon" | "admin" | "network" | "apiKey";

/** Libellé et couleur de chaque pastille. */
export const TAGS: Record<TagId, { label: string; tone: "neutral" | "accent" | "ok" | "warn" | "danger" }> = {
  mole: { label: "Mole", tone: "neutral" },
  native: { label: "Natif", tone: "accent" },
  preview: { label: "Aperçu d'abord", tone: "ok" },
  deletes: { label: "Supprime des fichiers", tone: "danger" },
  appleSilicon: { label: "Apple Silicon", tone: "neutral" },
  admin: { label: "Administrateur", tone: "neutral" },
  network: { label: "Réseau", tone: "warn" },
  apiKey: { label: "Clé API gratuite", tone: "neutral" },
};

/** Pastilles qui ne se déduisent pas du catalogue des commandes. */
const EXTRA_TAGS: Record<string, TagId[]> = {
  snapshots: ["admin"],
  toolchains: ["deletes"],
  startup: ["admin"],
  ports: ["admin"],
  touchid: ["admin"],
  network: ["network"],
  update: ["network"],
  virustotal: ["network", "apiKey"],
};

/** Pastilles d'un outil : origine (Mole ou natif), puis ce qu'il faut savoir avant de le lancer. */
export function toolTags(command: Command): TagId[] {
  const tags: TagId[] = [command.argv.length > 0 ? "mole" : "native"];
  if (command.requiresAppleSilicon) tags.push("appleSilicon");
  if (command.destructive) tags.push("deletes");
  if (hasDryRunDefault(command) && command.destructive) tags.push("preview");
  return [...tags, ...(EXTRA_TAGS[command.id] ?? [])];
}
