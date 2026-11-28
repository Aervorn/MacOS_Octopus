#!/bin/bash
#
# Retire la version Swift du dépôt, une fois la version Tauri prête (étape 9 de TAURI.md).
# Le code Swift reste accessible par le tag « swift-final ».
#
# Avant : git tag swift-final main && git push origin swift-final
# Usage : ./scripts/remove-swift.sh   (sur la branche tauri)

set -euo pipefail
cd "$(dirname "$0")/.."

git rev-parse -q --verify swift-final >/dev/null \
    || { echo "Crée d'abord le tag : git tag swift-final main && git push origin swift-final" >&2; exit 1; }

# Fichiers suivis par git : app Swift, projet XcodeGen, ancien script de DMG
git rm -r -q --ignore-unmatch Octopus project.yml scripts/make-dmg.sh
# Fichiers générés ou de travail, non suivis
rm -rf Octopus Octopus.xcodeproj Support tauri-poc .trash-pending _to_delete

# .gitignore sans les entrées Xcode
cat > .gitignore <<'EOF'
# macOS
.DS_Store

# Builds
build/
dist/
node_modules/
src-tauri/target/
src-tauri/gen/
EOF
git add .gitignore
rm -- "$0"
git rm -q --cached --ignore-unmatch scripts/remove-swift.sh
echo "Version Swift retirée. Vérifie avec « git status », puis commite."
