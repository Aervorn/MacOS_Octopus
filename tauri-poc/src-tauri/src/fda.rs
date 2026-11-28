//! Accès complet au disque : l'app l'a-t-elle, et les commandes qu'elle lance en héritent-elles ?
//!
//! macOS attribue l'autorisation au « processus responsable » : `mo`, `brew` ou `ls` lancés par
//! Octopus en profitent seulement si c'est bien Octopus (et pas la WebView, ni un Terminal) qui
//! est vu comme responsable. C'est ce que vérifie `child`.

use serde::Serialize;
use std::process::{Command, Stdio};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FdaReport {
    /// Fichier protégé testé (le premier qui existe), comme Permissions.swift.
    probe: Option<String>,
    /// Lecture directe par l'app.
    app: Option<bool>,
    /// Lecture par un processus enfant (/usr/bin/head).
    child: Option<bool>,
    child_output: String,
}

fn probes() -> Vec<String> {
    let home = std::env::var("HOME").unwrap_or_default();
    vec![
        format!("{home}/Library/Application Support/com.apple.TCC/TCC.db"),
        format!("{home}/Library/Safari/Bookmarks.plist"),
        "/Library/Application Support/com.apple.TCC/TCC.db".into(),
    ]
}

#[tauri::command]
pub fn fda_check() -> FdaReport {
    // Aucune modification, et rien de ce qui est lu n'est conservé.
    let Some(probe) = probes().into_iter().find(|p| std::path::Path::new(p).exists()) else {
        return FdaReport { probe: None, app: None, child: None, child_output: String::new() };
    };
    let app = std::fs::File::open(&probe).is_ok();
    let child = Command::new("/usr/bin/head")
        .args(["-c", "1", &probe])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output();
    let (child_ok, child_output) = match child {
        Ok(o) => (o.status.success(), String::from_utf8_lossy(&o.stderr).trim().to_string()),
        Err(e) => (false, e.to_string()),
    };
    FdaReport { probe: Some(probe), app: Some(app), child: Some(child_ok), child_output }
}

/// Ouvre Réglages Système › Confidentialité et sécurité › Accès complet au disque.
#[tauri::command]
pub fn open_fda_settings() -> Result<(), String> {
    Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
