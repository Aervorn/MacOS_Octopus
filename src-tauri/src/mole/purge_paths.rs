//! Dossiers scannés par `mo purge` : fichier ~/.config/mole/purge_paths de Mole.
//!
//! Format de Mole : un dossier par ligne, « ~ » accepté, lignes vides et « # » ignorées.
//! Fichier absent ou sans dossier : Mole scanne ses dossiers habituels (DEFAULTS).
//! Avec au moins un dossier : Mole ne scanne plus que ceux-là.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Dossiers habituels de Mole (MOLE_PURGE_DEFAULT_SEARCH_PATHS, lib/clean/purge_shared.sh),
/// relatifs au dossier personnel. Seulement affichés : c'est Mole qui les utilise.
const DEFAULTS: &[&str] = &[
    "www", "dev", "Projects", "GitHub", "Code", "Workspace", "Repos", "Development", "Developer",
    "Library/CloudStorage",
];

/// En-tête repris du modèle que Mole écrit lui-même (lib/manage/purge_paths.sh).
const HEADER: &str = "# Mole Purge Paths - Directories to scan for project artifacts\n\
# Add one path per line (supports ~ for home directory)\n\
# Delete all paths to use defaults\n\
# (Édité par Octopus)\n";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub path: String,
    pub exists: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurgePaths {
    /// Dossiers choisis ; vide : Mole utilise ses dossiers habituels.
    pub custom: Vec<Folder>,
    /// Dossiers habituels de Mole qui existent sur ce Mac.
    pub defaults: Vec<Folder>,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

fn config_file(home: &Path) -> PathBuf {
    home.join(".config/mole/purge_paths")
}

/// Lignes utiles du fichier, « ~ » remplacé par le dossier personnel (comme Mole).
fn parse(text: &str, home: &Path) -> Vec<String> {
    let home = home.to_string_lossy();
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| match l.strip_prefix('~') {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{home}{rest}"),
            _ => l.to_string(),
        })
        .collect()
}

/// Contenu du fichier : en-tête, puis un dossier par ligne (« ~ » pour le dossier personnel).
fn format(paths: &[String], home: &Path) -> String {
    let home = home.to_string_lossy();
    let mut out = String::from(HEADER);
    for path in paths {
        match path.strip_prefix(home.as_ref()) {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => out.push_str(&format!("~{rest}\n")),
            _ => out.push_str(&format!("{path}\n")),
        }
    }
    out
}

/// Refuse ce que Mole lirait mal ; retire les doublons. Un dossier absent est gardé
/// (disque externe débranché) : Mole le signale et passe au suivant.
fn validate(paths: Vec<String>) -> Result<Vec<String>, String> {
    let mut clean: Vec<String> = Vec::new();
    for raw in paths {
        let path = raw.trim().trim_end_matches('/').to_string();
        let path = if path.is_empty() && raw.trim().starts_with('/') { "/".to_string() } else { path };
        if path.chars().any(char::is_control) {
            return Err(format!("Chemin invalide : {raw:?}"));
        }
        if !path.starts_with('/') {
            return Err(format!("Le chemin doit être absolu : {path}"));
        }
        if path == "/" {
            return Err("Scanner tout le disque n'est pas permis : choisis le dossier de tes projets.".into());
        }
        if !clean.contains(&path) {
            clean.push(path);
        }
    }
    Ok(clean)
}

fn folder(path: String) -> Folder {
    let exists = Path::new(&path).is_dir();
    Folder { path, exists }
}

pub fn read() -> Result<PurgePaths, String> {
    let home = home();
    let custom = match std::fs::read_to_string(config_file(&home)) {
        Ok(text) => parse(&text, &home),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e.to_string()),
    };
    let defaults = DEFAULTS
        .iter()
        .map(|d| folder(home.join(d).to_string_lossy().into_owned()))
        .filter(|f| f.exists)
        .collect();
    Ok(PurgePaths { custom: custom.into_iter().map(folder).collect(), defaults })
}

/// Remplace la liste. Une liste vide garde l'en-tête seul : Mole revient à ses dossiers habituels.
pub fn write(paths: Vec<String>) -> Result<PurgePaths, String> {
    let paths = validate(paths)?;
    let home = home();
    let file = config_file(&home);
    let dir = file.parent().expect("dossier de configuration");
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Écriture dans un fichier voisin puis renommage : jamais de fichier à moitié écrit
    let tmp = dir.join(".purge_paths.octopus");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(format(&paths, &home).as_bytes()).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
    read()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_skips_comments_and_expands_tilde() {
        let home = Path::new("/Users/yohan");
        let text = "# titre\n\n  ~/Developer  \n/Volumes/Dev\n~other\n~\n";
        assert_eq!(parse(text, home), vec!["/Users/yohan/Developer", "/Volumes/Dev", "~other", "/Users/yohan"]);
    }

    #[test]
    fn format_round_trips() {
        let home = Path::new("/Users/yohan");
        let paths = vec!["/Users/yohan/Developer".to_string(), "/Volumes/Dev".to_string(), "/Users/yohanne".to_string()];
        let text = format(&paths, home);
        assert!(text.contains("\n~/Developer\n"));
        assert!(text.contains("\n/Users/yohanne\n"));
        assert_eq!(parse(&text, home), paths);
    }

    #[test]
    fn empty_list_keeps_only_comments() {
        assert!(parse(&format(&[], Path::new("/Users/yohan")), Path::new("/Users/yohan")).is_empty());
    }

    #[test]
    fn validate_rejects_bad_paths() {
        assert!(validate(vec!["relatif".into()]).is_err());
        assert!(validate(vec!["/".into()]).is_err());
        assert!(validate(vec!["/tmp\n/etc".into()]).is_err());
        assert!(validate(vec!["/nexiste/pas/du/tout".into()]).is_ok());
        assert_eq!(validate(vec!["/tmp/".into(), "/tmp".into()]).unwrap(), vec!["/tmp"]);
    }
}
