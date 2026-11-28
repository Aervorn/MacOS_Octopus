# Octopus — prototypes Tauri (étape 0)

Petite app Tauri 2 qui vérifie les cinq points durs de la migration avant de commencer la vraie.
Elle ne touche pas au projet Swift : tout est dans ce dossier `tauri-poc/`.

| # | Prototype | Ce qui est vérifié | Code |
|---|---|---|---|
| 1 | Terminal intégré | `portable-pty` + xterm.js : TUI de Mole, couleurs, clavier, Ctrl-C, `sudo` avec Touch ID, débit | `src-tauri/src/pty.rs`, `src/Terminal.tsx` |
| 2 | Droits administrateur | Portage de `PrivilegedShell` : `sudo` + Touch ID, sinon fenêtre de mot de passe (`osascript`), annulation | `src-tauri/src/privileged.rs` |
| 3 | Icônes d'apps | `NSWorkspace.iconForFile` via objc2, converti en PNG pour la page | `src-tauri/src/icons.rs` |
| 4 | Build et signature | Binaire universel, signature « Aervorn Code Signing », DMG | `src-tauri/tauri.conf.json`, `src-tauri/src/info.rs` |
| 5 | Accès complet au disque | Autorisation vue par l'app **et** par les commandes qu'elle lance | `src-tauri/src/fda.rs` |

## Prérequis (une seule fois)

```sh
# Rust (si absent)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Les deux architectures, pour le build universel
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

Node est déjà nécessaire pour le site ; la version installée suffit (Node 20 ou plus).

## Lancer en développement

```sh
cd ~/Developer/MacOS_Octopus/tauri-poc
npm install
npm run tauri dev
```

La première compilation Rust prend plusieurs minutes, les suivantes quelques secondes.
Prototypes 1 à 3 : à tester ici.

## Construire l'app (prototypes 4 et 5)

```sh
npm run tauri build -- --target universal-apple-darwin
open "src-tauri/target/universal-apple-darwin/release/bundle/macos/Octopus POC.app"
```

Le DMG est dans `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`.
L'accès complet au disque se teste avec cette app construite : en `tauri dev`, c'est le Terminal
qui est vu comme responsable des processus, pas l'app.

L'identifiant est `io.github.aervorn.octopus.poc`, différent de celui d'Octopus : le prototype
n'interfère pas avec l'app installée et ses autorisations.

## Ce qu'il faut me rapporter

Dans chaque écran, les boutons « Ça marche » / « Problème » notent le verdict (pastille dans la
barre latérale). Pour chaque « Problème », une capture ou le message d'erreur suffit.

1. **Terminal** : `mo status` et `mo analyze` s'affichent et se pilotent au clavier ; `mo uninstall --dry-run`
   montre son sélecteur ; « sudo -v » demande Touch ID (ou le mot de passe) **dans** le terminal ;
   « Débit » : le temps affiché ; « Ctrl-C » affiche « Interrompu par un signal (Interrupt…) ».
2. **Admin** : « Lancer en root » affiche `0` et `root` ; annuler affiche « Autorisation annulée ».
3. **Icônes** : vraies icônes, nettes ; temps par icône.
4. **Build** : `x86_64 arm64`, `Authority=Aervorn Code Signing`, taille du DMG.
5. **Accès disque** : deux « Refusé » sans autorisation, deux « Autorisé » après avoir ajouté l'app
   dans Réglages Système.

Les erreurs de compilation éventuelles sont aussi à me rapporter telles quelles : je n'ai pas pu
compiler l'app complète pour macOS (voir plus bas).

## Ce qui a été vérifié sans Mac

- TypeScript : `tsc --noEmit` et `vite build` passent.
- `pty.rs` : la logique du PTY (lancement, lecture UTF-8, code de sortie, redimensionnement, arrêt)
  a été compilée et exécutée sous Linux avec `portable-pty` 0.9.
- `icons.rs` : signatures relues dans les sources de `objc2-app-kit` 0.3.2 et `objc2-foundation` 0.3.2.
- `tauri.conf.json` : clés relues dans les sources de `tauri-utils` 2.10.
- Non vérifié : la compilation complète pour macOS, et tout le comportement à l'exécution sur le Mac.

## Après l'étape 0

Ce dossier est jetable : une fois les verdicts connus, la vraie app partira d'un projet propre
(étape 1 du plan), en reprenant `pty.rs`, `privileged.rs` et `icons.rs`.
