//! Toolchains et SDK de développement que Mole signale sans les supprimer : toolchains Rust,
//! versions de l'Android NDK, archives Xcode et runtimes des simulateurs.
//!
//! Mole vide déjà les caches de développement (`mo clean`) et les dossiers de build des projets
//! (`mo purge`). Ici, l'utilisateur choisit lui-même : chaque élément vient avec sa taille, et
//! celui qui sert encore (toolchain par défaut, version la plus récente) est signalé.

use crate::sys::process;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Rust,
    Ndk,
    Archive,
    Runtime,
}

/// Pourquoi garder un élément (affiché en pastille par la page).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Keep {
    /// Toolchain Rust par défaut ou active : rustup refuse de s'en passer.
    Default,
    /// Version la plus récente (NDK, runtime d'une plateforme, dernière archive d'une app).
    Newest,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub kind: Kind,
    /// Identifiant transmis pour la suppression (nom de toolchain, version, chemin relatif, UUID).
    pub id: String,
    pub name: String,
    pub detail: Option<String>,
    pub path: Option<String>,
    pub size: Option<u64>,
    /// Date ISO 8601 : création (archives) ou dernière utilisation (runtimes).
    pub date: Option<String>,
    pub keep: Option<Keep>,
    /// Faux si l'outil propriétaire ne permet pas de le supprimer (runtime fourni avec Xcode).
    pub removable: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Target {
    pub kind: Kind,
    pub id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Failure {
    pub id: String,
    pub message: String,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

fn env_dir(var: &str) -> Option<PathBuf> {
    std::env::var(var).ok().filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Taille sur le disque (comme le Finder), en octets.
fn size_of(path: &str) -> Option<u64> {
    let out = process::run("/usr/bin/du", &["-sk", path], &[]).ok()?;
    out.stdout.split_whitespace().next()?.parse::<u64>().ok().map(|k| k * 1024)
}

/// Nom sans rien qui puisse sortir d'un dossier ou d'une commande.
fn safe_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+".contains(c))
}

/// Compare « 26.1.10909125 » et « 27.0.12077973 » nombre par nombre.
fn version_key(version: &str) -> Vec<u64> {
    version.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse().unwrap_or(0)).collect()
}

// ---- Rust ----

fn rustup() -> Option<PathBuf> {
    let cargo = env_dir("CARGO_HOME").unwrap_or_else(|| home().join(".cargo"));
    [cargo.join("bin/rustup"), "/opt/homebrew/bin/rustup".into(), "/usr/local/bin/rustup".into()]
        .into_iter()
        .find(|p| p.is_file())
}

fn rustup_home() -> PathBuf {
    env_dir("RUSTUP_HOME").unwrap_or_else(|| home().join(".rustup"))
}

/// Sortie de `rustup toolchain list` :
/// « stable-aarch64-apple-darwin (active, default) », « nightly-aarch64-apple-darwin »…
pub fn parse_toolchains(output: &str) -> Vec<(String, bool)> {
    output
        .lines()
        .filter_map(|line| {
            let mut parts = line.trim().splitn(2, ' ');
            let name = parts.next()?.trim();
            let flags = parts.next().unwrap_or("");
            let default = flags.contains("default") || flags.contains("active");
            safe_name(name).then(|| (name.to_string(), default))
        })
        .collect()
}

fn rust_items() -> Vec<Item> {
    let Some(rustup) = rustup() else { return Vec::new() };
    let Ok(out) = process::run(&rustup.to_string_lossy(), &["toolchain", "list"], &[]) else { return Vec::new() };
    let dir = rustup_home().join("toolchains");
    parse_toolchains(&out.stdout)
        .into_iter()
        .map(|(name, default)| {
            let path = dir.join(&name);
            Item {
                kind: Kind::Rust,
                id: name.clone(),
                detail: None,
                path: path.is_dir().then(|| path.to_string_lossy().into_owned()),
                name,
                size: None,
                date: None,
                keep: default.then_some(Keep::Default),
                removable: !default,
            }
        })
        .collect()
}

// ---- Android NDK ----

fn ndk_dir() -> PathBuf {
    env_dir("ANDROID_HOME")
        .or_else(|| env_dir("ANDROID_SDK_ROOT"))
        .unwrap_or_else(|| home().join("Library/Android/sdk"))
        .join("ndk")
}

fn ndk_items() -> Vec<Item> {
    let dir = ndk_dir();
    let Ok(entries) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut versions: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| safe_name(n) && n.starts_with(|c: char| c.is_ascii_digit()))
        .collect();
    versions.sort_by_key(|v| std::cmp::Reverse(version_key(v)));
    versions
        .into_iter()
        .enumerate()
        .map(|(i, version)| Item {
            kind: Kind::Ndk,
            path: Some(dir.join(&version).to_string_lossy().into_owned()),
            name: format!("NDK {version}"),
            id: version,
            detail: None,
            size: None,
            date: None,
            keep: (i == 0).then_some(Keep::Newest),
            removable: true,
        })
        .collect()
}

// ---- Archives Xcode ----

fn archives_dir() -> PathBuf {
    home().join("Library/Developer/Xcode/Archives")
}

/// Nom, version et date de création lus dans l'Info.plist d'une archive.
fn archive_info(path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(value) = plist::Value::from_file(path.join("Info.plist")) else { return (None, None, None) };
    let Some(dict) = value.as_dictionary() else { return (None, None, None) };
    let name = dict.get("Name").and_then(|v| v.as_string()).map(str::to_string);
    let date = dict.get("CreationDate").and_then(|v| v.as_date()).map(|d| d.to_xml_format());
    let version = dict.get("ApplicationProperties").and_then(|v| v.as_dictionary()).and_then(|props| {
        let short = props.get("CFBundleShortVersionString").and_then(|v| v.as_string())?;
        Some(match props.get("CFBundleVersion").and_then(|v| v.as_string()) {
            Some(build) if build != short => format!("{short} ({build})"),
            _ => short.to_string(),
        })
    });
    (name, version, date)
}

fn archive_items() -> Vec<Item> {
    let root = archives_dir();
    let Ok(days) = std::fs::read_dir(&root) else { return Vec::new() };
    let mut items: Vec<Item> = days
        .flatten()
        .filter(|d| d.path().is_dir())
        .flat_map(|day| {
            let day_name = day.file_name().to_string_lossy().into_owned();
            std::fs::read_dir(day.path())
                .into_iter()
                .flatten()
                .flatten()
                .filter(|a| a.path().extension().is_some_and(|e| e == "xcarchive"))
                .map(move |archive| {
                    let file = archive.file_name().to_string_lossy().into_owned();
                    let (name, version, date) = archive_info(&archive.path());
                    Item {
                        kind: Kind::Archive,
                        id: format!("{day_name}/{file}"),
                        name: name.unwrap_or_else(|| file.trim_end_matches(".xcarchive").to_string()),
                        detail: version,
                        path: Some(archive.path().to_string_lossy().into_owned()),
                        size: None,
                        date: date.or_else(|| Some(day_name.clone())),
                        keep: None,
                        removable: true,
                    }
                })
                .collect::<Vec<_>>()
        })
        .collect();
    // La plus récente de chaque app garde ses dSYM : c'est elle qui symbolise les plantages
    items.sort_by(|a, b| b.date.cmp(&a.date));
    let mut seen = std::collections::HashSet::new();
    for item in &mut items {
        if seen.insert(item.name.clone()) {
            item.keep = Some(Keep::Newest);
        }
    }
    items
}

// ---- Runtimes des simulateurs ----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimRuntime {
    identifier: String,
    version: Option<String>,
    build: Option<String>,
    platform_identifier: Option<String>,
    size_bytes: Option<u64>,
    deletable: Option<bool>,
    last_used_at: Option<String>,
    path: Option<String>,
}

/// « com.apple.platform.iphonesimulator » → « iOS »
fn platform_name(identifier: &str) -> &'static str {
    match identifier.rsplit('.').next().unwrap_or("") {
        "iphonesimulator" => "iOS",
        "watchsimulator" => "watchOS",
        "appletvsimulator" => "tvOS",
        "xrsimulator" => "visionOS",
        _ => "Simulateur",
    }
}

/// Sortie de `xcrun simctl runtime list -j` : un objet indexé par UUID.
pub fn parse_runtimes(json: &str) -> Vec<Item> {
    let Ok(map) = serde_json::from_str::<HashMap<String, SimRuntime>>(json) else { return Vec::new() };
    let mut items: Vec<(String, Vec<u64>, Item)> = map
        .into_values()
        .filter(|r| is_uuid(&r.identifier))
        .map(|r| {
            let platform = platform_name(r.platform_identifier.as_deref().unwrap_or(""));
            let version = r.version.clone().unwrap_or_default();
            let item = Item {
                kind: Kind::Runtime,
                id: r.identifier.clone(),
                name: format!("{platform} {version}").trim().to_string(),
                detail: r.build.clone(),
                path: r.path.clone(),
                size: r.size_bytes,
                date: r.last_used_at.clone(),
                keep: None,
                removable: r.deletable.unwrap_or(false),
            };
            (platform.to_string(), version_key(&version), item)
        })
        .collect();
    // Par plateforme, la version la plus récente d'abord
    items.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
    let mut seen = std::collections::HashSet::new();
    items
        .into_iter()
        .map(|(platform, _, mut item)| {
            if seen.insert(platform) {
                item.keep = Some(Keep::Newest);
            }
            item
        })
        .collect()
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.chars().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { c == '-' } else { c.is_ascii_hexdigit() })
}

fn runtime_items() -> Vec<Item> {
    // Sans Xcode, xcrun propose d'installer les outils : on ne le lance que si Xcode est là
    if !Path::new("/Applications/Xcode.app").exists() && !Path::new("/Library/Developer/CoreSimulator").exists() {
        return Vec::new();
    }
    match process::run("/usr/bin/xcrun", &["simctl", "runtime", "list", "-j"], &[]) {
        Ok(out) if out.success => parse_runtimes(&out.stdout),
        _ => Vec::new(),
    }
}

// ---- Liste et suppression ----

fn all_items() -> Vec<Item> {
    [rust_items(), ndk_items(), archive_items(), runtime_items()].concat()
}

/// Tous les éléments, avec leur taille (mesurée en parallèle quand l'outil ne la donne pas).
pub fn list() -> Vec<Item> {
    let mut items = all_items();
    items.par_iter_mut().for_each(|item| {
        if item.size.is_none() {
            item.size = item.path.as_deref().and_then(size_of);
        }
    });
    items
}

fn remove_one(item: &Item) -> Result<(), String> {
    if !item.removable {
        return Err("Cet élément ne peut pas être supprimé.".into());
    }
    match item.kind {
        Kind::Rust => {
            let rustup = rustup().ok_or("rustup est introuvable.")?;
            let out = process::run(&rustup.to_string_lossy(), &["toolchain", "uninstall", &item.id], &[]).map_err(|e| e.to_string())?;
            if out.success { Ok(()) } else { Err(out.combined.trim().to_string()) }
        }
        Kind::Runtime => {
            let out = process::run("/usr/bin/xcrun", &["simctl", "runtime", "delete", &item.id], &[]).map_err(|e| e.to_string())?;
            if out.success { Ok(()) } else { Err(out.combined.trim().to_string()) }
        }
        // NDK et archives : à la Corbeille, récupérables jusqu'à ce qu'elle soit vidée
        Kind::Ndk | Kind::Archive => {
            let path = item.path.as_deref().ok_or("Chemin introuvable.")?;
            crate::disk::trash::move_to_trash(Path::new(path))
        }
    }
}

/// Supprime les éléments demandés. Seuls ceux de la liste du moment sont acceptés : la page ne
/// transmet que des identifiants, jamais de chemin. Renvoie les échecs.
pub fn remove(targets: &[Target]) -> Vec<Failure> {
    let items = all_items();
    targets
        .iter()
        .filter_map(|target| {
            let result = match items.iter().find(|i| i.kind == target.kind && i.id == target.id) {
                Some(item) => remove_one(item),
                None => Err("Élément introuvable : la liste a changé, actualise-la.".into()),
            };
            result.err().map(|message| Failure { id: target.id.clone(), message })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toolchains_are_parsed() {
        let out = "stable-aarch64-apple-darwin (active, default)\nnightly-aarch64-apple-darwin\n1.80.0-aarch64-apple-darwin\n";
        let list = parse_toolchains(out);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0], ("stable-aarch64-apple-darwin".into(), true));
        assert!(!list[1].1 && !list[2].1);
        // Ancien format de rustup
        assert!(parse_toolchains("stable-x86_64-apple-darwin (default)")[0].1);
        // Rien d'exécutable ne passe
        assert!(parse_toolchains("../../etc (default)\n$(rm -rf ~)").is_empty());
    }

    #[test]
    fn versions_compare_by_number() {
        assert!(version_key("27.0.12077973") > version_key("26.1.10909125"));
        assert!(version_key("17.10") > version_key("17.9"));
    }

    #[test]
    fn runtimes_are_parsed_newest_first() {
        let json = r#"{
          "AAAAAAAA-1111-2222-3333-444444444444": {"identifier":"AAAAAAAA-1111-2222-3333-444444444444","version":"17.5","build":"21F79","platformIdentifier":"com.apple.platform.iphonesimulator","sizeBytes":7000000000,"deletable":true,"lastUsedAt":"2025-03-01T10:00:00Z"},
          "BBBBBBBB-1111-2222-3333-444444444444": {"identifier":"BBBBBBBB-1111-2222-3333-444444444444","version":"18.2","build":"22C150","platformIdentifier":"com.apple.platform.iphonesimulator","sizeBytes":8000000000,"deletable":true},
          "CCCCCCCC-1111-2222-3333-444444444444": {"identifier":"CCCCCCCC-1111-2222-3333-444444444444","version":"11.2","platformIdentifier":"com.apple.platform.watchsimulator","deletable":false},
          "pas-un-uuid": {"identifier":"pas-un-uuid","version":"1.0"}
        }"#;
        let items = parse_runtimes(json);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].name, "iOS 18.2");
        assert_eq!(items[0].keep, Some(Keep::Newest));
        assert_eq!(items[1].name, "iOS 17.5");
        assert_eq!(items[1].keep, None);
        assert_eq!(items[2].name, "watchOS 11.2");
        assert!(!items[2].removable);
    }

    #[test]
    fn unknown_targets_are_refused() {
        let failures = remove(&[Target { kind: Kind::Ndk, id: "../../Documents".into() }]);
        assert_eq!(failures.len(), 1);
    }
}
