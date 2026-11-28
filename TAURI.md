# Octopus — app Tauri

Octopus est écrit en Tauri 2 + Rust + React + TypeScript depuis la 1.0.0 (28/11/2026). L'app
Swift s'est arrêtée à la 0.3.1 : son code a été retiré du dépôt (1.1.2) et reste accessible par le
tag `swift-final`. Documentation
complète : Trilium, « Développement / Octopus ».

## Lancer

```sh
npm install
npm run tauri dev                                        # développement
npm run tauri build -- --target universal-apple-darwin   # app + DMG universels, signés
```

Prérequis : Rust (`rustup target add aarch64-apple-darwin x86_64-apple-darwin`) et Node 20+.

## Organisation

| Dossier | Rôle |
|---|---|
| `src-tauri/src/` | Rust : commandes Tauri (`commands.rs`), processus et terminal (`sys/`), Mole (`mole/`), disque (`disk/`), outils natifs (`tools/`) |
| `src/app/` | Coque : barre latérale, état global (zustand) |
| `src/features/<outil>/` | Une vue par outil |
| `src/ui/` | Composants partagés : `Card`, `Ring`, `AreaChart`, `Modal`, `Sheet`, `ConfirmDialog`, `ToolHeader`, `Icon` |
| `src/terminal/` | Terminal intégré : xterm.js unique, session par outil |
| `src/styles/tokens.css` | Thèmes (clair, noir, abyssal), couleurs de catégorie, typo, rayons |
| `src/locales/` | Traductions (voir plus bas) |
| `src-tauri/mole-commands.json` | Catalogue des commandes de Mole (embarqué à la compilation) |

## Règles

- La page n'exécute jamais de commande : elle appelle des commandes Rust typées (`src/lib/ipc.ts`).
  Pour Mole, elle envoie l'identifiant de la commande et les valeurs des options ; Rust reconstruit
  la ligne depuis le manifeste (`mole/command.rs`) et ignore toute option non déclarée.
- Textes : `tr("Texte en français")`, la clé est le français, comme en Swift. Arguments :
  `tr("Mole {{0}}", version)`. L'interface tutoie.
- Traductions anglaises : toutes dans `src/locales/en.json` (clé = texte français).
- Couleurs : uniquement via les variables de `tokens.css`, pour que les trois thèmes suivent.
- Tests Rust : `cd src-tauri && cargo test`.

## Où en est la migration

- [x] Étape 0 — prototypes (`tauri-poc/`)
- [x] Étape 1 — socle : thèmes, traductions, barre latérale depuis le manifeste, accueil, réglages, détection de Mole
- [x] Étape 2 — cœur Mole : fiches de commande, terminal intégré, installation et mises à jour de Mole
- [x] Étape 3 — accueil avec données réelles, état du système (en direct), historique ; bascule Vue / Terminal
- [x] Étape 4 — explorateur de disque : scanner Rust parallèle, anneaux / rectangles, gros fichiers, vieux et gros, artefacts, Corbeille
- [x] Étape 5 — sécurité (10 vérifications, mises à jour), inspecteur d'app, réseau, ports, instantanés ; anneau Sécurité sur l'accueil
- [x] Étape 6 — éléments de démarrage, apps par défaut (Launch Services via objc2), réglages cachés et maintenance, éditeur /etc/hosts ; icônes AppKit en cache (`sys/icons.rs`)
- [x] Étape 7 — SSH : clés (fichiers et agent, 1Password), hôtes de ~/.ssh/config (sans perte, options héritées, test de connexion), hôtes connus ; opérations à phrase de passe dans le terminal
- [x] Étape 8 — Homebrew : mises à jour (exclusions, apps qui se mettent à jour seules, casks bloqués), paquets installés (désinstallation avec dépendances), cohérence (écarts de version, apps adoptables, doublons), services, entretien ; icônes d'apps dans Ports réseau
- [x] Compléments : Réseau (Wi-Fi via CoreWLAN + autorisation de localisation, test de débit, appareils du réseau local avec Bonjour et fabricants IEEE), raccourcis dans État du système et Éléments de démarrage
  - Appareils : depuis macOS 27, la table ARP IPv4 est vide pour une app compilée (même avec « Réseau local ») ; elle est lue avec les droits administrateur
- [x] Étape 9 — mises à jour Tauri (bandeau, réglages), transition depuis Sparkle, reprise des préférences Swift, accès complet au disque, version 1.0.0, `scripts/release.sh`, README
- [ ] Étape 10 — au-delà de la parité : barre des menus et notifications faites (1.1.0) ; restent les sélecteurs natifs pour Mole et la palette ⌘K
- Ensuite : 1.1.1 (onglet Ouverture de session des éléments de démarrage, champs sans majuscule automatique), 1.1.2 (compteur Homebrew de la barre des menus)

## Publication de la 1.0.0 (faite le 28/11/2026, gardée pour mémoire)

1. Outils : `brew install create-dmg`. `sign_update` (Sparkle) vient des anciens builds Swift (`build/spm`, ignoré par git et conservé par `remove-swift.sh`). La clé de mise à jour de Tauri est celle de Flux (`~/.tauri/flux-updater.key`), sa clé publique est déjà dans `src-tauri/tauri.conf.json`.
2. `npm install` (met à jour package-lock.json avec les plugins de mise à jour ; le script utilise `npm ci`).
3. Marquer la dernière version Swift : `git tag swift-final main && git push origin swift-final`
4. Sur la branche tauri : `./scripts/remove-swift.sh`, puis commit et fusion dans main.
5. `./scripts/release.sh`, puis les commandes qu'il affiche (commit, `gh release create`, puis commit d'appcast.xml).

Les versions Swift installées lisent appcast.xml sur main : Sparkle y trouve la 1.0.0 (build 5) et l'installe à leur place. Les versions suivantes passent par `latest.json` (plugin updater de Tauri) ; `release.sh` continue de réécrire appcast.xml pour les retardataires.

## Consignes du projet (à reporter dans les instructions du Project claude.ai)

### Code
- App Tauri 2 : interface React + TypeScript dans `src/`, cœur Rust dans `src-tauri/`. `npm run tauri dev` pour développer.
- Textes de l'interface : `tr("…")` avec la clé en français ; ajouter la traduction anglaise de chaque nouveau texte dans `src/locales/en.json`.
- L'interface tutoie l'utilisateur. Les commentaires du code sont en français.
- Réutiliser les composants de `src/ui/` (Card, ValueRow, Ring, AreaChart, Modal, Sheet, ConfirmDialog…).
- La page n'envoie jamais de ligne de commande : Rust la construit à partir de valeurs vérifiées. Les commandes longues ou qui demandent un mot de passe passent par le terminal intégré (`launchCommand` + `session.start`) ; les autres par `sys::process::run`, ou `sys::privileged::run` pour root.
- Claude ne peut pas compiler pour macOS : c'est Yohan qui compile et teste. Signaler ce qui n'a pas pu être vérifié.

### Release (dans cet ordre)
1. Version identique dans `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` et `package.json` ; `bundle.macOS.bundleVersion` +1 (Sparkle compare ce numéro).
2. README.md et README.fr.md : fonctionnalités, et section « ### x.y.z » en tête de l'historique (notes de version et bandeau de mise à jour).
3. Yohan lance `./scripts/release.sh`, puis : commit « Octopus x.y.z » + push (sans appcast.xml), `gh release create …` (DMG, .app.tar.gz, latest.json), puis commit « Appcast x.y.z » + push.
4. Site web, une fois la release publiée : src/data/octopus.ts (version, released, facts, points des sections).
