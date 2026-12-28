<p align="center">
  <img src="Design/Octopus-icon.svg" width="128" alt="Icône d'Octopus" />
</p>

<h1 align="center">Octopus</h1>

<p align="center">
  <a href="https://github.com/Aervorn/MacOS_Octopus/releases/latest"><img src="https://img.shields.io/github/v/release/Aervorn/MacOS_Octopus?label=version&color=3FBED6" alt="Dernière version" /></a>
  <img src="https://img.shields.io/badge/macOS-14%2B-1C1B33?logo=apple&logoColor=white" alt="macOS 14+" />
  <img src="https://img.shields.io/badge/Apple%20Silicon%20%26%20Intel-universelle-60A5FA" alt="App universelle" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-2DD4BF" alt="Licence MIT" /></a>
</p>

<p align="center">
  <a href="README.md">🇬🇧 English</a> · 🇫🇷 Français
</p>

---

Octopus prend soin de ton Mac : nettoyage, gestion des apps, vérifications de sécurité et outils système, dans une seule fenêtre macOS native.

Ses fonctions de nettoyage et d'entretien sont une interface graphique pour [Mole](https://github.com/tw93/Mole), l'outil en ligne de commande de tw93 : toutes les commandes de Mole, y compris celles absentes du menu de `mo`, sont rangées par catégorie avec leurs options en cases à cocher, et s'exécutent dans un vrai terminal intégré (les écrans interactifs de Mole, `sudo` et Touch ID fonctionnent comme dans le Terminal). Autour, Octopus ajoute ses propres outils natifs : vérifications de sécurité dans l'esprit de [SilentKnight](https://eclecticlight.co/lockrattler-systhist/), clés SSH, ports réseau, éléments de démarrage, Homebrew, réglages cachés et plus encore.

Octopus est disponible en français et en anglais, selon la langue de ton Mac ou celle choisie dans ses réglages.

> [!NOTE]
> **Fait avec l'aide de l'IA.** Octopus est un projet personnel, construit avec [Claude](https://claude.ai), l'assistant IA d'Anthropic : mes compétences seules n'auraient pas suffi à le coder entièrement moi-même. J'ai décidé de ce que l'app devait faire, fait les choix de conception et testé chaque version sur mon propre Mac ; Claude a écrit une grande partie du code. Autant le dire franchement.

> [!IMPORTANT]
> **Octopus n'est pas affilié à Mole ni à son auteur.** Il pilote le `mo` installé sur ton Mac, sans le modifier. Les commandes qui suppriment des fichiers sont celles de Mole : prévisualise-les d'abord.

## 📸 Captures d'écran

<p align="center">
  <img src="docs/screenshots/home_fr.png" width="800" alt="Accueil d'Octopus" />
</p>

| État du système | Explorer le disque |
|:---:|:---:|
| <img src="docs/screenshots/system_fr.png" width="400" alt="État du système" /> | <img src="docs/screenshots/disk_fr.png" width="400" alt="Explorer le disque" /> |
| **Nettoyer le disque** | **Vérifications de sécurité** |
| <img src="docs/screenshots/disk-cleaner_fr.png" width="400" alt="Nettoyer le disque" /> | <img src="docs/screenshots/security_fr.png" width="400" alt="Vérifications de sécurité" /> |
| **Homebrew** | **Clés SSH** |
| <img src="docs/screenshots/homebrew_fr.png" width="400" alt="Homebrew" /> | <img src="docs/screenshots/ssh_fr.png" width="400" alt="Clés SSH" /> |
| **Page de section** | **VirusTotal** |
| <img src="docs/screenshots/section_fr.png" width="400" alt="Page de la section Sécurité" /> | <img src="docs/screenshots/virustotal_fr.png" width="400" alt="VirusTotal" /> |

<p align="center">
  <strong>Barre des menus et notifications</strong><br />
  <img src="docs/screenshots/notifications_fr.png" width="800" alt="Réglages de la barre des menus et de la surveillance" />
</p>

## ✨ Fonctionnalités

### 🏠 Accueil

Le score de santé du Mac et ses anneaux (processeur, mémoire, sécurité, disque, batterie), les choses à faire (Mole à installer ou à mettre à jour, disque presque plein, points de sécurité, accès complet au disque), les dernières commandes lancées et une carte par section, à sa couleur, avec ses outils.

### 🧹 Nettoyage (Mole)

- **Nettoyer le disque** : caches, logs, fichiers temporaires et restes d'apps déjà désinstallées. Les chemins protégés sont modifiables.
- **Artefacts de projets** : vieux artefacts de build (`node_modules`, `target`, `dist`, `.venv`…). Choisis les dossiers racines de tes projets avec le sélecteur de macOS, vois les dossiers que Mole scanne et retires-en si besoin. Les artefacts modifiés depuis moins de 7 jours (un projet que tu compiles, par exemple) restent décochés par Mole.
- **Fichiers d'installation** : `.dmg`, `.pkg`, `.iso`, `.xip`, `.zip` qui traînent.
- **Instantanés Time Machine** : les copies locales et leur suppression, l'espace libre, et l'espace purgeable que macOS libère tout seul.
- **Toolchains et SDK** : ce que Mole signale sans y toucher : toolchains Rust, versions de l'Android NDK, archives Xcode et runtimes des simulateurs, chacun avec sa taille. La toolchain par défaut, la version la plus récente et la dernière archive de chaque app sont signalées ; les versions du NDK et les archives vont à la Corbeille.
- **Aperçu d'abord** : `--dry-run` est coché par défaut sur toutes les commandes qui suppriment ; une vraie exécution demande confirmation. La ligne de commande générée est toujours affichée avant le lancement. Dans les Réglages, l'aperçu peut être décoché par défaut, outil par outil, pour les commandes que tu lances souvent pour de vrai.

### 📦 Gestion des apps

- **Désinstaller des apps** (Mole) : une app et tous ses fichiers associés.
- **Alléger les apps universelles** (Mole, Apple Silicon) : retire le code Intel.
- **Apps par défaut** : quelle app ouvre quel type de fichier ou de lien, et la changer, pour un type ou plusieurs d'un coup. Des extensions peuvent être ajoutées à la liste.
- **Éléments de démarrage** : LaunchAgents et LaunchDaemons installés par des apps, avec leur signature et leur état ; filtres en un clic (en cours, désactivés, à vérifier), élément vérifié marqué OK pour qu'il ne compte plus dans « à vérifier » (il y revient si son plist change), activation, désactivation et mise à la Corbeille de plusieurs éléments à la fois, affichage du plist. Onglet **Ouverture de session** : les apps ouvertes à l'ouverture de session, celles dont l'app est introuvable signalées, et retrait de la liste en quelques clics.
- **Homebrew** : paquets à mettre à jour et mise à jour en un clic, formules et casks installés (avec l'icône de l'app de chaque cask), services, nettoyage et `autoremove`. Chaque paquet a sa fiche : versions, dépendances, paquets qui l'utilisent, taille sur le disque et remarques de Homebrew. Octopus détecte et répare aussi un cask bloqué sur « already an App at… ». Un paquet peut être exclu des mises à jour et réintégré à tout moment ; les apps qui se mettent à jour seules sont signalées et laissées de côté par « Tout mettre à jour » (coche-les pour forcer leur mise à jour). Sélectionne plusieurs paquets d'un coup avec **Maj** + clic, **⌘A** ou la case au-dessus de la liste. La désinstallation peut aussi effacer les données de l'app (`--zap`), prévient avant de retirer une formule dont d'autres paquets ont besoin, et lance `autoremove` ensuite. Un onglet **Cohérence** repère les apps mises à jour sans Homebrew (pour les resynchroniser, ou les faire oublier à Homebrew sans toucher à l'app), les apps installées à la main qu'un cask pourrait gérer (à lui confier une par une ou par lots), et les apps en double. Les mises à jour ne s'arrêtent jamais sur la confirmation `[y/n]` de Homebrew.

### 📊 Système (Mole)

- **État du système** : CPU, mémoire, disques, réseau, batterie et processus les plus gourmands, en direct et en graphiques, avec des raccourcis vers les outils liés.
- **Explorer le disque** : une analyse native et rapide du Mac ou d'un dossier, en anneaux ou en rectangles, où l'on descend d'un clic ; avec les plus gros fichiers, les fichiers anciens et volumineux, les artefacts de développement, et la mise à la Corbeille. Les cinq derniers dossiers analysés se relancent en un clic.
- **Optimiser** : rafraîchit les caches et services système, et lance les tâches d'entretien sans risque.
- **Historique** : les opérations et suppressions récentes de Mole.

### 🛡️ Sécurité

- **Vérifications** : SIP, volume système signé, politique de démarrage sécurisé, Gatekeeper, FileVault, coupe-feu, mises à jour automatiques, XProtect et ses derniers scans, firmware, et mises à jour macOS et de sécurité en attente (vérifiées à l'ouverture de la vue).
- **Inspecteur d'app** : qui a signé une app, si elle vient de l'App Store ou est notarisée (une analyse automatique d'Apple, pas un examen), si elle est dans un bac à sable, sa quarantaine et ses droits (entitlements) ; retrait de l'attribut de quarantaine. Les vérifications brutes `spctl` et `codesign` peuvent aussi être lancées dans le terminal.
- **VirusTotal** : dépose des fichiers (ou des apps) pour les faire vérifier par plus de 70 antivirus. Seule l'empreinte SHA-256 du fichier est envoyée ; un fichier que VirusTotal ne connaît pas peut être envoyé sur demande, après un avertissement, avec la progression de l'envoi et de l'analyse en direct. Rapport détaillé par antivirus, quotas du compte (heure, jour, mois). Demande une clé API [VirusTotal](https://www.virustotal.com) gratuite, gardée dans le Trousseau de macOS.

### 🧰 Outils

- **Clés SSH** : tes clés et celles de l'agent (1Password compris), les hôtes de `~/.ssh/config` avec un éditeur en formulaire (options héritées, vérification des adresses), les hôtes connus, le test de connexion, et l'envoi d'une clé publique vers un hôte.
- **Ports réseau** : quel processus écoute sur quel port, avec son icône et sa ligne de commande ; processus root compris, avec Touch ID.
- **Réseau** : adresses, routeur, DNS et IP publique ; le Wi-Fi (signal, bande, canal, norme, débit de la liaison) ; le débit en direct de chaque interface ; un test de débit (outil `networkQuality` de macOS) ; les appareils du réseau local, avec leurs noms, leurs services Bonjour (imprimante, AirPlay, Home Assistant…) et leur fabricant ; le diagnostic (ping, traceroute, résolution DNS, vidage du cache DNS) et l'éditeur du fichier `hosts`.
- **Réglages cachés** : options du Finder, des captures d'écran, du Dock et de maintenance, d'habitude accessibles seulement avec `defaults write`. Le délai d'apparition du Dock se saisit aussi librement, par exemple 1000 s quand une autre app le remplace.

### ⚙️ Mole lui-même

Touch ID pour `sudo` et complétion du shell, avec leur état affiché à l'ouverture de l'outil. Mises à jour de Mole : Octopus repère une nouvelle version et la met à jour avec Homebrew ou `mo update`, selon la façon dont Mole a été installé. **Réglages › Mises à jour** montre les versions d'Octopus et de Mole côte à côte (en vert si elles sont à jour, en orange si une mise à jour existe), et un lien discret pour désinstaller Mole. Si Mole est absent, Octopus le signale dans chaque outil de Mole et propose de l'installer.

### 🧭 Pages de section

Clique sur le titre d'une section dans la barre latérale, sur une carte de l'accueil, ou appuie sur **⌘1** à **⌘6** : la page de la section liste ses outils avec une description détaillée, des pastilles (Mole ou natif, supprime des fichiers, administrateur, réseau…), leur état en direct (mises à jour Homebrew, éléments de démarrage à vérifier, sécurité, place à récupérer, santé du Mac…), leur dernière ouverture, et une action rapide (lancer l'aperçu, vérifier maintenant, choisir des fichiers, activer Touch ID…). Les flèches passent d'un outil à l'autre, **⌘0** ramène à l'accueil. Un point orange à côté d'une section, dans la barre latérale, signale qu'un de ses outils demande ton attention. Sur la page Sécurité, dépose une app pour l'inspecter, ou d'autres fichiers pour les faire vérifier par VirusTotal.

### 🎨 Interface

Français ou anglais ; thèmes Clair, Noir, Abyssal ou comme macOS ; sections de la barre latérale et en-têtes des outils colorés par catégorie, barre latérale à la largeur de son plus long libellé ou redimensionnée en tirant sur son bord ; terminal intégré ([xterm.js](https://xtermjs.org)) pour la sortie en couleurs de Mole et ses écrans au clavier.

### 🔔 Barre des menus et notifications

Réglages › Surveillance : Octopus vérifie en arrière-plan ce que tu choisis, chaque vérification avec sa fréquence : mises à jour Homebrew (hors paquets épinglés et exclus), nouvelle version de Mole, espace disque faible (seuil réglable), vérifications de sécurité en alerte, nettoyage conseillé (aperçu de `mo clean`, seuil réglable), nouveaux éléments de démarrage (LaunchAgents et LaunchDaemons) et mises à jour de macOS. Une notification ne part que s'il y a du nouveau, et un clic dessus ouvre le bon outil. Option **barre des menus** : fermer la fenêtre la masque et retire Octopus du Dock, son icône résume ce qui attend, avec à côté le nombre de mises à jour Homebrew disponibles : un clic montre les mises à jour Homebrew disponibles, un double-clic ouvre Octopus, un clic droit affiche le menu complet ; ⌘Q le quitte toujours. Option **ouverture à la connexion** (démarrage sans fenêtre avec la barre des menus) et plage **ne pas déranger la nuit**. Tout est désactivé par défaut.

- **Limite :** une app qui quitte automatiquement les apps sans fenêtre ouverte fermera aussi Octopus quand tu fermes sa fenêtre. Ajoute Octopus à ses exceptions pour le garder dans la barre des menus.

## 🧩 Compatibilité

**macOS 14 (Sonoma) ou plus récent**, sur Mac Apple Silicon et Intel.

[Mole](https://github.com/tw93/Mole) est nécessaire pour les fonctions de nettoyage, de désinstallation d'apps et de système : Octopus peut l'installer pour toi. Les autres outils fonctionnent sans. Homebrew n'est nécessaire que pour la vue Homebrew.

## 🔐 Autorisations

| Autorisation | Pourquoi | Quand |
|---|---|---|
| **Accès complet au disque** | Permet à Mole de nettoyer les dossiers protégés, et aux vérifications de sécurité de lire les journaux système. | Signalé sur l'accueil ; à accorder depuis **Réglages › Autorisations**. |
| **Mot de passe administrateur / Touch ID** | Les commandes qui demandent root (certaines vérifications, ports root, instantanés, `hosts`, éléments de démarrage du système, liste des appareils du réseau). | Seulement quand tu en lances une. Touch ID est utilisé s'il est activé pour `sudo`. |
| **Localisation** (facultatif) | macOS ne donne le nom du réseau Wi-Fi qu'aux apps autorisées. Octopus ne lit jamais la position du Mac. | Quand tu cliques sur **Autoriser la localisation** dans la vue Réseau. |
| **1Password** (facultatif) | Utiliser les clés de l'agent SSH de 1Password. | Quand une connexion SSH a besoin d'une clé. |
| **Notifications** (facultatif) | Te prévenir quand la surveillance trouve quelque chose à faire. | Quand tu actives la surveillance, ou depuis **Réglages › Barre des menus et notifications**. |
| **Automatisation de System Events** (facultatif) | Lire et retirer les apps ouvertes à l'ouverture de session. | Quand tu ouvres l'onglet **Ouverture de session** des éléments de démarrage. |
| **Trousseau** (facultatif) | Garder ta clé API VirusTotal. | Quand tu enregistres la clé dans l'outil VirusTotal. |

## 🔒 Confidentialité

Octopus ne collecte et n'envoie rien sur toi : pas de compte, pas de statistiques, pas de pistage. Les seules requêtes réseau qu'il fait lui-même sont :

- la dernière version de Mole (GitHub) ;
- ton adresse IP publique, dans la vue Réseau et seulement si tu la demandes ([ipify](https://www.ipify.org)) ;
- VirusTotal, seulement dans l'outil VirusTotal et avec ta clé API : l'empreinte SHA-256 des fichiers que tu vérifies, les quotas de ton compte, et un fichier lui-même seulement si tu choisis de l'envoyer (il devient alors accessible aux partenaires de VirusTotal) ;
- le test de débit, seulement quand tu le lances (serveurs d'Apple, par l'outil `networkQuality` de macOS) ;
- la liste publique des fabricants de l'IEEE, seulement si tu la télécharges (aucune adresse de tes appareils n'est envoyée) ;
- les vérifications de la surveillance, si tu l'actives : les mêmes requêtes que la dernière version de Mole, Homebrew et `softwareupdate` ci-dessus ;
- les mises à jour d'Octopus (ce dépôt GitHub) ;
- les outils que tu lances (Homebrew, `softwareupdate`, ping, SSH…), exactement comme depuis le Terminal.

## 📥 Installation

1. Télécharge `Octopus-x.y.z.dmg` depuis la [dernière version](https://github.com/Aervorn/MacOS_Octopus/releases/latest).
2. Ouvre-le et fais glisser **Octopus** sur le dossier **Applications**.
3. Lance Octopus depuis ton dossier Applications.

> [!WARNING]
> **Octopus n'est pas notarisé par Apple.** Il est signé avec le certificat de l'auteur, pas avec un compte Apple Developer payant, donc macOS le bloque à la première ouverture. C'est normal, il suffit de l'autoriser une fois :
>
> 1. Ouvre Octopus : macOS indique qu'il ne peut pas le vérifier. Clique sur **Terminé**.
> 2. Ouvre **Réglages Système › Confidentialité et sécurité** et descends jusqu'à la section **Sécurité**.
> 3. À côté du message concernant Octopus, clique sur **Ouvrir quand même**, puis confirme avec ton mot de passe.
>
> Si tu préfères le Terminal : `xattr -dr com.apple.quarantine /Applications/Octopus.app`
>
> Tu peux vérifier que le téléchargement est authentique en comparant son empreinte SHA-256 (`shasum -a 256 Octopus-x.y.z.dmg`) avec celle indiquée dans les notes de version.

## 🔄 Mettre à jour

Octopus vérifie au lancement, puis une fois par jour, si une nouvelle version existe. Un bandeau l'annonce avec ses nouveautés, dans la langue de l'app ; **Installer et relancer** fait le reste. La vérification peut aussi être lancée depuis **Réglages › Mises à jour**. Les mises à jour sont signées, et Octopus refuse tout fichier qui n'a pas été signé par l'auteur.

Depuis une version 0.x (version Swift), la mise à jour vers la 1.0 s'installe comme d'habitude, et tes préférences (thème, langue, exclusions Homebrew) sont reprises.

## 📝 Historique des versions

### 1.6.1
- **Homebrew** : sélectionne plusieurs paquets d'un coup dans Mises à jour, Installés et Cohérence : **Maj** + clic pour une plage, **⌘A** pour toute la liste. Mises à jour et Installés ont aussi une case pour tout cocher ou tout décocher.
- **Homebrew** : la liste des paquets exclus affiche exactement deux rangées, sans couper la troisième.
- **Homebrew** : la liste des paquets exclus reste en place une fois toutes les mises à jour faites, au lieu de remonter.

### 1.6.0
- **Explorer le disque** : les cinq derniers dossiers analysés sont proposés sur l'écran de départ, pour les relancer en un clic ou les retirer de la liste.
- **Réglages cachés** : le délai d'apparition du Dock a un champ de saisie libre, au-delà des 2 s du curseur (1000 s, par exemple, avec DockDoor Pro).
- **Réglages** : la page s'affiche sur deux colonnes quand la fenêtre est assez large.
- **Homebrew** : la liste des paquets exclus défile seule au-delà de deux rangées, et ses cartes affichent le nom du paquet (la description au survol).
- **Homebrew** : quand toutes les mises à jour concernent des apps qui se mettent à jour seules, la page explique comment les forcer.
- **Homebrew** : **Mettre à jour la sélection** laisse de côté les paquets épinglés.

### 1.5.1
- **Homebrew** : une app n'est plus proposée à Homebrew seulement parce qu'elle porte le même nom qu'un cask d'un autre éditeur.
- **Homebrew** : **Resynchroniser** réinstalle maintenant l'app (`brew reinstall`) au lieu de ne rien faire.
- **Homebrew** : une app restée intacte depuis son installation par Homebrew n'est plus signalée comme « mise à jour sans Homebrew », même si son numéro de version diffère de celui du cask (installateurs, par exemple). Hermes Desktop ne reste plus dans cette liste.
- **Homebrew** : les boutons ne comptent plus que les paquets sélectionnés encore présents dans la liste.
- **Homebrew** : la page ouverte se relit après chaque vérification en arrière-plan, en accord avec le nombre de la barre des menus ; si `brew` ne peut pas être lu, une erreur s'affiche au lieu de « Tout est à jour ».

### 1.5.0
- **Toolchains et SDK** (nouvel outil, section Nettoyage) : anciennes toolchains Rust, versions de l'Android NDK, archives Xcode et runtimes des simulateurs, que Mole signale sans les supprimer. Chacun avec sa taille et un bouton pour l'afficher dans le Finder ; la toolchain par défaut, la version la plus récente et la dernière archive de chaque app sont signalées. Les versions du NDK et les archives vont à la Corbeille.
- **Barre des menus** : le nombre de mises à jour Homebrew disponibles s'affiche à côté de l'icône.
- **Mises à jour** : les notes de version du bandeau et des Réglages suivent la langue de l'app (à partir de la mise à jour suivante).

### 1.4.0
- **Éléments de démarrage** : marque **OK** un élément à vérifier une fois que tu l'as vérifié : il ne compte plus dans « à vérifier » (carte, point de la barre latérale, page de section). Il y revient si son plist change, et « Remettre à vérifier » annule.
- **Barre des menus** : un clic sur l'icône liste les mises à jour Homebrew disponibles (cinq au plus, avec leurs versions), un double-clic ouvre Octopus, un clic droit garde le menu complet.
- **Homebrew** : les mises à jour ne s'arrêtent plus sur la confirmation `[y/n]` ajoutée par Homebrew 6.
- **VirusTotal** : l'état de l'analyse est celui lu chez VirusTotal (« en file d'attente », « analyse en cours ») au lieu de toujours « en file d'attente » ; un rapport encore vide (fichier tout juste envoyé, par Octopus ou une autre app) est relu jusqu'à ce qu'il soit complet ; « En attente de son tour » pour la file d'Octopus.
- **Artefacts de projets** : explique pourquoi les artefacts récents (moins de 7 jours, comme le `target/` d'un projet Rust que tu compiles) restent décochés dans Mole.

### 1.3.0
- **Pages de section** : clique sur le titre d'une section dans la barre latérale (ou appuie sur ⌘1 à ⌘6) pour ouvrir sa page. Chaque outil y a une description détaillée, des pastilles (Mole ou natif, supprime des fichiers, administrateur…), son état en direct, sa dernière ouverture et une action rapide (lancer l'aperçu, vérifier maintenant, choisir des fichiers…). Les flèches passent d'un outil à l'autre.
- **Accueil** : une carte par section, à sa couleur, sous les dernières commandes ; les dernières commandes tiennent maintenant sur deux colonnes.
- Barre latérale : un point orange à côté d'une section quand un de ses outils demande ton attention.
- Page Sécurité : dépose une app pour l'ouvrir dans l'Inspecteur d'app, ou d'autres fichiers pour les faire vérifier par VirusTotal.
- ⌘0 ramène à l'accueil.
- Homebrew : « Tout est à jour » en vert, un seul bouton « Actualiser » dans l'onglet Cohérence (il relance aussi l'analyse des apps), et « 0 octets » en vert quand il n'y a rien à nettoyer.
- Terminal : texte plus clair avant le lancement d'une commande.

### 1.2.0
- **VirusTotal** : nouvel outil de la section Sécurité. Dépose des fichiers ou des apps pour les faire vérifier par plus de 70 antivirus : seule l'empreinte du fichier est envoyée. Un fichier inconnu peut être envoyé sur demande, avec la progression de l'envoi en direct (pourcentage, vitesse, temps restant) et l'avancement de l'analyse. Rapport détaillé par antivirus, quotas du compte, clé API gardée dans le Trousseau.
- **Artefacts de projets** : choisis les dossiers racines de tes projets avec le sélecteur de macOS, vois les dossiers que Mole scanne et retires-en si besoin.
- **Réglages** : l'aperçu `--dry-run` peut être décoché par défaut, outil par outil. Une vraie exécution demande toujours confirmation.
- **Réglages › Mises à jour** : la version de Mole à côté de celle d'Octopus, en vert si elle est à jour et en orange si une mise à jour existe, avec les boutons d'installation et de mise à jour. « Désinstaller Mole » arrive ici, en lien discret, et quitte la barre latérale.
- **Touch ID pour sudo** et **Complétion du shell** : l'état s'affiche dès l'ouverture de l'outil. Le bouton « État » disparaît.
- Barre latérale : sa largeur s'adapte au plus long libellé (« Alléger les apps universelles » n'est plus coupé), et elle se redimensionne en tirant sur son bord (double-clic pour revenir à la largeur automatique).
- Homebrew : les listes défilent seules, les onglets, les boutons et les en-têtes de colonnes restent visibles.
- Mole absent : chaque outil de Mole affiche un bandeau orange avec un bouton « Installer Mole ».
- Terminal : quand une commande attend dans un autre outil (une confirmation, un mot de passe), un bouton mène à elle.
- La dernière version de Mole est revérifiée après l'installation de Mole, ou si GitHub n'avait pas répondu au lancement.
- Fenêtre « À propos » : formulation corrigée (« il pilote l'outil en ligne de commande Mole installé sur ton Mac »).

### 1.1.2
- Barre des menus : le nombre de mises à jour Homebrew suit ce qu'affiche l'outil Homebrew. Les mises à jour faites entre deux vérifications et les paquets exclus entre-temps n'y restent plus.

### 1.1.1
- **Éléments de démarrage** : nouvel onglet **Ouverture de session**, avec les apps ouvertes à l'ouverture de session, celles que contrôle « Login Items » dans Optimiser. Les apps introuvables (restes d'apps désinstallées) sont signalées et se retirent de la liste, même quand plusieurs portent le même nom.
- Champs de texte : plus de majuscule ni de correction automatiques dans les recherches, noms d'hôtes ou chemins.
- Barre des menus : les réglages expliquent pourquoi Octopus peut se fermer avec sa fenêtre (une app qui quitte les apps sans fenêtre) et comment l'éviter.

### 1.1.0
- **Barre des menus et notifications** : Octopus surveille en arrière-plan les mises à jour Homebrew et Mole, l'espace disque, la sécurité, le nettoyage, les nouveaux éléments de démarrage et les mises à jour de macOS, chacun avec sa fréquence, et te prévient par une notification. Option pour le garder dans la barre des menus (sans icône dans le Dock), l'ouvrir à la connexion et ne pas te déranger la nuit.
- Fenêtre « À propos d'Octopus » reprise de la version Swift : version, Mole, crédits et liens. Elle s'ouvre depuis le menu Octopus ou les réglages.
- Menu de l'app en français ou en anglais, selon la langue choisie, avec « Réglages… » (⌘,).
- La fenêtre retrouve sa taille et sa position au relancement.
- Accueil et État du système : l'état de santé, la pression mémoire et l'état de la batterie sont traduits.
- État du système en mode terminal : l'affichage ne défile plus en boucle (le terminal recevait une mauvaise taille).
- Réglages cachés : cartes réparties en colonnes équilibrées, la page tient mieux sur un petit écran.
- Instantanés Time Machine : barre d'actions plus claire, sans boutons inutiles quand il n'y a rien à supprimer.

### 1.0.0
- **Nouvelle version d'Octopus**, réécrite avec [Tauri](https://tauri.app) (Rust et React) : interface redessinée, thèmes Clair, Noir et Abyssal, barre latérale colorée par catégorie.
- Explorer le disque : nouvelle analyse native, bien plus rapide, en anneaux ou en rectangles, avec les plus gros fichiers, les fichiers anciens et volumineux, et les artefacts de développement.
- Réseau : Wi-Fi (signal, bande, canal), débit en direct, test de débit, et appareils du réseau local avec leurs noms, services et fabricants.
- Homebrew : fiche détaillée de chaque paquet, exclusions plus lisibles, apps confiées à Homebrew par lots.
- État du système : graphique du débit réseau et raccourcis vers les outils liés. Éléments de démarrage : filtres en un clic.
- Clés SSH : vérification des adresses et des noms d'utilisateur dans l'éditeur d'hôtes.
- Mises à jour : un bandeau annonce les nouvelles versions, installées et relancées en un clic. Tes préférences de la version précédente sont reprises.

### 0.3.1
- Sécurité : l'installation des mises à jour des données XProtect depuis **Mises à jour en attente** n'échoue plus avec « No such update ».

### 0.3.0
- Homebrew : nouvel onglet **Cohérence**. Il repère les apps mises à jour sans Homebrew (DMG installé à la main…) pour les resynchroniser, ou pour faire oublier une app à Homebrew sans y toucher (une bêta, par exemple). Il liste aussi les apps installées à la main qu'un cask pourrait gérer, et les apps installées en double.
- Homebrew : les mises à jour affichent la version réellement présente sur le Mac ; les apps qui se mettent à jour seules sont signalées et laissées de côté par **Tout mettre à jour**.
- Homebrew : la désinstallation peut aussi effacer les données de l'app (`--zap`), prévient quand d'autres paquets ont besoin d'une formule, et retire ensuite les dépendances inutiles (`autoremove`).
- Compatible avec le nouvel emplacement du catalogue des paquets de Homebrew (Homebrew 7).
- Time Machine : l'espace purgeable est expliqué (macOS le libère tout seul) et affiché en gris plutôt qu'en orange.
- Nouvelles cartes pour les chiffres de Time Machine et de l'explorateur de disque, et cartes encadrées sur l'accueil et dans l'état du système.

### 0.2.0
- Chaque outil a désormais son propre terminal : changer d'outil n'affiche plus la commande de l'outil précédent.
- Homebrew : exclure un paquet des mises à jour (clic droit), puis le réintégrer plus tard.
- Inspecteur d'app : bac à sable toujours indiqué, ce que la notarisation garantit ou non, chaîne de signature complète, et un bouton qui lance `spctl` et `codesign` dans le terminal.
- Description plus claire d'**Optimiser**.
- Fermer la fenêtre principale quitte maintenant Octopus, au lieu de laisser la fenêtre des Réglages ouverte.

### 0.1.0
- Première version publique, en français et en anglais.
- Toutes les commandes de Mole avec leurs options, exécutées dans un terminal intégré ; installation et mise à jour de Mole.
- Vues natives pour l'état du système, l'explorateur de disque et l'historique.
- Vérifications de sécurité, inspecteur d'app, clés SSH, ports réseau, réseau, éléments de démarrage, Homebrew, instantanés Time Machine, apps par défaut et réglages cachés.
- Vue d'accueil, mode clair et sombre, fenêtre **À propos**, icône conçue pour macOS 26, mises à jour Sparkle.

## 🛠️ Compiler depuis les sources

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent et [Rust](https://rustup.rs) (Xcode n'est pas nécessaire, seuls ses outils en ligne de commande le sont : `xcode-select --install`).

```bash
git clone https://github.com/Aervorn/MacOS_Octopus.git
cd MacOS_Octopus
npm install
npm run tauri dev
```

`npm run tauri build` fabrique l'app et son DMG dans `src-tauri/target/release/bundle/`.

```
src/                    interface (React, TypeScript)
├── app/                fenêtre, barre latérale, bandeau de mise à jour
├── features/           une vue par outil (disque, sécurité, réseau, Homebrew, SSH…)
├── terminal/           terminal intégré (xterm.js)
├── ui/                 composants communs (cartes, anneaux, graphiques…)
└── locales/en.json     traductions anglaises (les clés sont les textes français)
src-tauri/              cœur de l'app (Rust)
├── src/mole/           détection, commandes et mises à jour de Mole
├── src/tools/          outils natifs (sécurité, réseau, Homebrew, SSH, démarrage…)
├── src/disk/           analyse du disque
└── mole-commands.json  le catalogue des commandes de Mole et de leurs options
Design/                 icône et fond du DMG
scripts/release.sh      fabrique une version : DMG, mise à jour signée, notes
```

Les commandes de Mole sont décrites dans `src-tauri/mole-commands.json` (titre, options, actions) : une nouvelle option de Mole n'y demande en général qu'une ligne. Pour des raisons de sécurité, l'interface n'envoie jamais de ligne de commande : le cœur en Rust la reconstruit à partir de ce catalogue.

`scripts/release.sh` fabrique une version comme celles publiées (app universelle signée, DMG, archive de mise à jour signée, `latest.json`, notes). Il faut [create-dmg](https://github.com/create-dmg/create-dmg), un certificat de signature (son nom se règle en haut du script, et seul `src-tauri/tauri.release.conf.json` l'utilise : n'importe qui peut compiler sans), une clé de mise à jour (`npm run tauri signer generate`) dont la partie publique va dans `src-tauri/tauri.conf.json`, et `sign_update` de Sparkle pour les utilisateurs de l'ancienne version Swift.

## 🤝 Contribuer et signaler un problème

Les signalements de bugs, idées et pull requests sont les bienvenus !

- **Un bug ?** [Ouvre une issue](https://github.com/Aervorn/MacOS_Octopus/issues/new) avec ta version de macOS, ta version de Mole (`mo --version`), ce que tu as fait et ce qui s'est passé.
- **Un problème avec un nettoyage lui-même ?** Il vient sans doute de Mole : vérifie s'il se produit aussi avec `mo` dans le Terminal, et si oui, signale-le sur le [dépôt de Mole](https://github.com/tw93/Mole/issues).
- **Une pull request ?** Garde-la centrée sur un seul changement. Les textes de l'interface sont écrits en français dans le code et traduits en anglais dans `src/locales/en.json`.

## ⚠️ Avertissement

Octopus est fourni **« tel quel », sans aucune garantie**. Les commandes de nettoyage et système suppriment des fichiers et modifient des réglages : prévisualise-les, et garde une sauvegarde de ton Mac. L'auteur ne peut être tenu responsable d'aucune perte de données ni d'aucun autre dommage.

Octopus n'est affilié ni à Mole, ni à Apple, ni à Homebrew, ni à 1Password, ni à The Eclectic Light Company. Leurs noms ne servent qu'à décrire le fonctionnement de l'app.

## 📄 Licence

Octopus est distribué sous [licence MIT](LICENSE).

Il pilote [Mole](https://github.com/tw93/Mole) (GPL-3.0), qui n'est pas inclus et s'installe séparément. Il est construit avec [Tauri](https://tauri.app) (MIT / Apache-2.0) et son terminal utilise [xterm.js](https://xtermjs.org) (MIT).
