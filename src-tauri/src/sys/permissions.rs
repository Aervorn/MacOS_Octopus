//! Accès complet au disque (portage de Permissions.swift). Les commandes lancées par Octopus
//! (mo, brew, lsof…) héritent de ses autorisations : c'est à Octopus qu'il faut l'accorder.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status { Granted, Missing, Unknown }

/// Ouvrir un fichier protégé : possible seulement avec l'accès complet au disque.
/// Rien n'est lu ni modifié.
pub fn full_disk_access() -> Status {
    let home = std::env::var("HOME").unwrap_or_default();
    let probes = [
        format!("{home}/Library/Application Support/com.apple.TCC/TCC.db"),
        format!("{home}/Library/Safari/Bookmarks.plist"),
        "/Library/Application Support/com.apple.TCC/TCC.db".to_string(),
    ];
    let mut saw_protected = false;
    for path in probes.iter().filter(|p| std::path::Path::new(p).exists()) {
        saw_protected = true;
        if std::fs::File::open(path).is_ok() { return Status::Granted; }
    }
    if saw_protected { Status::Missing } else { Status::Unknown }
}

/// Emplacement de l'app (« /Applications/Octopus.app »), pour la glisser dans Réglages Système.
pub fn app_bundle() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let text = exe.to_string_lossy();
    text.find(".app/").map(|i| text[..i + 4].to_string())
}
