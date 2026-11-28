//! Installation de Mole : où est `mo`, sa version, comment il a été installé
//! (portage de MoleService.swift, sans la requête GitHub, qui viendra à l'étape 2).

use crate::sys::process;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum MoleState {
    Missing,
    #[serde(rename_all = "camelCase")]
    Installed {
        path: String,
        version: Option<String>,
        /// « homebrew » (mise à jour par `brew upgrade mole`) ou « script » (`mo update`).
        method: String,
        /// Chemin de `brew` quand Mole a été installé avec Homebrew.
        brew: Option<String>,
    },
}

pub fn detect() -> MoleState {
    let Some(path) = locate() else { return MoleState::Missing };
    let version = process::run(&path, &["--version"], &[("NO_COLOR", "1")])
        .ok()
        .filter(|o| o.success)
        .and_then(|o| first_version(&o.stdout));
    let resolved = std::fs::canonicalize(&path)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| path.clone());
    let brew = homebrew_prefix(&resolved).map(|prefix| format!("{prefix}/bin/brew"));
    MoleState::Installed {
        path,
        version,
        method: if brew.is_some() { "homebrew" } else { "script" }.into(),
        brew,
    }
}

/// Une app lancée depuis le Finder n'hérite pas du PATH du shell : emplacements connus
/// d'abord, puis un zsh de connexion.
fn locate() -> Option<String> {
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        "/opt/homebrew/bin/mo".to_string(),
        "/usr/local/bin/mo".to_string(),
        format!("{home}/.local/bin/mo"),
    ];
    if let Some(found) = candidates.into_iter().find(|p| is_executable(p)) {
        return Some(found);
    }
    let output = process::run("/bin/zsh", &["-l", "-c", "command -v mo"], &[]).ok()?;
    let path = output.stdout.trim().to_string();
    (path.starts_with('/') && is_executable(&path)).then_some(path)
}

fn is_executable(path: &str) -> bool {
    use std::os::unix::fs::PermissionsExt;
    Path::new(path)
        .metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// Le binaire Homebrew est un lien vers `<préfixe>/Cellar/mole/<version>/…`.
pub fn homebrew_prefix(resolved: &str) -> Option<String> {
    resolved.split_once("/Cellar/").map(|(prefix, _)| prefix.to_string())
}

/// Premier numéro de version (« Mole V1.51.0 (abc) » → « 1.51.0 »).
pub fn first_version(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            let mut dots = 0;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && dots < 2)) {
                if bytes[i] == b'.' {
                    // Un point doit être suivi d'un chiffre pour compter
                    if !bytes.get(i + 1).is_some_and(|b| b.is_ascii_digit()) {
                        break;
                    }
                    dots += 1;
                }
                i += 1;
            }
            if dots >= 1 {
                return Some(text[start..i].to_string());
            }
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_extracted() {
        assert_eq!(first_version("Mole V1.51.0 (build 3)").as_deref(), Some("1.51.0"));
        assert_eq!(first_version("mo version 1.9").as_deref(), Some("1.9"));
        assert_eq!(first_version("v2.0.1.4").as_deref(), Some("2.0.1"));
        assert_eq!(first_version("build 3."), None);
        assert_eq!(first_version("aucune"), None);
    }

    #[test]
    fn homebrew_prefix_from_cellar_path() {
        assert_eq!(
            homebrew_prefix("/opt/homebrew/Cellar/mole/1.51.0/bin/mo").as_deref(),
            Some("/opt/homebrew")
        );
        assert_eq!(homebrew_prefix("/Users/yohan/.local/bin/mo"), None);
    }
}
