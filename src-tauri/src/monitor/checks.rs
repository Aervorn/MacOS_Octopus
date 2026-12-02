//! Les vérifications elles-mêmes. Chacune est bloquante (commandes, réseau) : elles tournent
//! sur le fil de la surveillance, jamais sur celui de l'interface.
//!
//! `Ok(None)` : rien à signaler. `Err` : vérification impossible (hors ligne, outil absent) ;
//! on garde alors le dernier résultat connu.

use super::settings::{Finding, Runtime, Settings};
use crate::mole::detect::{self, MoleState};
use crate::mole::update;
use crate::sys::process;
use crate::tools::{homebrew, launch_items, security};
use std::collections::BTreeSet;

const GB: u64 = 1_000_000_000;

pub fn run(id: &str, settings: &Settings, runtime: &mut Runtime) -> Result<Option<Finding>, String> {
    match id {
        "homebrew" => homebrew_updates(&runtime.brew_excluded),
        "mole" => mole_update(),
        "disk" => low_disk(settings.disk_threshold_gb),
        "security" => security_checks(),
        "cleanup" => cleanup(settings.cleanup_threshold_gb),
        "launchItems" => new_launch_items(runtime),
        "macos" => macos_updates(),
        other => Err(format!("vérification inconnue : {other}")),
    }
}

fn finding(check: &str, target: &str, items: Vec<String>, bytes: Option<u64>, fingerprint: String) -> Finding {
    Finding { check: check.into(), target: target.into(), count: items.len(), items, bytes, fingerprint, details: Vec::new() }
}

/// Paquets Homebrew à mettre à jour (hors paquets épinglés et exclus dans Octopus).
fn homebrew_updates(excluded: &[String]) -> Result<Option<Finding>, String> {
    let brew = homebrew::locate().ok_or("Homebrew n'est pas installé")?;
    // Index des versions à jour d'abord (comme « Rechercher » dans l'outil Homebrew)
    let _ = homebrew::run(&brew, &["update", "--quiet"]);
    let out = homebrew::run(&brew, &["outdated", "--json=v2"]).map_err(|e| e.to_string())?;
    let json = homebrew::json_in(&out.stdout).ok_or("réponse de brew illisible")?;
    Ok(homebrew_finding(homebrew::parse_outdated(&json), excluded))
}

/// Résultat à partir d'une liste `brew outdated` : partagé avec l'outil Homebrew, qui le remet
/// à jour à chaque lecture (sinon le menu garderait des mises à jour déjà faites).
pub fn homebrew_finding(outdated: Vec<homebrew::Outdated>, excluded: &[String]) -> Option<Finding> {
    let mut outdated: Vec<_> = outdated.into_iter().filter(|o| !o.pinned && !excluded.contains(&o.id)).collect();
    if outdated.is_empty() {
        return None;
    }
    outdated.sort_by(|a, b| a.name.cmp(&b.name));
    let fingerprint = outdated.iter().map(|o| format!("{}@{}", o.id, o.available)).collect::<Vec<_>>().join(",");
    let details = outdated.iter().map(|o| format!("{} → {}", o.installed, o.available)).collect();
    let mut found = finding("homebrew", "homebrew", outdated.into_iter().map(|o| o.name).collect(), None, fingerprint);
    found.details = details;
    Some(found)
}

/// Nouvelle version de Mole publiée sur GitHub.
fn mole_update() -> Result<Option<Finding>, String> {
    let MoleState::Installed { version: Some(installed), .. } = detect::detect() else {
        return Err("Mole n'est pas installé".into());
    };
    let latest = update::latest_version().ok_or("dernière version de Mole introuvable (hors ligne ?)")?;
    if !update::is_newer(&latest, &installed) {
        return Ok(None);
    }
    Ok(Some(finding("mole", "update", vec![latest.clone()], None, latest)))
}

/// Espace libre du disque de démarrage, en octets (`df` : sans l'espace purgeable).
fn free_space() -> Option<u64> {
    ["/System/Volumes/Data", "/"].iter().find_map(|volume| {
        let out = process::run("/bin/df", &["-k", volume], &[]).ok().filter(|o| o.success)?;
        parse_df(&out.stdout)
    })
}

fn parse_df(output: &str) -> Option<u64> {
    // Filesystem 1024-blocks Used Available Capacity …
    let line = output.lines().nth(1)?;
    let available: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
    Some(available * 1024)
}

fn low_disk(threshold_gb: u32) -> Result<Option<Finding>, String> {
    let free = free_space().ok_or("espace libre illisible")?;
    if free >= u64::from(threshold_gb) * GB {
        return Ok(None);
    }
    // Une seule alerte tant que le disque reste sous le seuil
    Ok(Some(finding("disk", "analyze", Vec::new(), Some(free), format!("sous {threshold_gb} Go"))))
}

/// Vérifications de sécurité en alerte (avertissement ou problème).
fn security_checks() -> Result<Option<Finding>, String> {
    let mut alerts: Vec<String> = security::check_all()
        .into_iter()
        .filter(|c| matches!(c.level, security::Level::Warning | security::Level::Bad))
        .map(|c| c.id.to_string())
        .collect();
    if alerts.is_empty() {
        return Ok(None);
    }
    alerts.sort();
    let fingerprint = alerts.join(",");
    Ok(Some(finding("security", "security", alerts, None, fingerprint)))
}

/// « Potential space: 4.22GB · 120 items » (ou « 4.22GB+ ») dans l'aperçu de `mo clean --dry-run`.
fn parse_potential_space(output: &str) -> Option<u64> {
    let line = output.lines().rev().find(|l| l.contains("Potential space"))?;
    let value = strip_ansi(line.split_once("Potential space:")?.1);
    let value = value.trim_start();
    let number_end = value.find(|c: char| !(c.is_ascii_digit() || c == '.'))?;
    let number: f64 = value[..number_end].parse().ok()?;
    let unit: String = value[number_end..].trim_start().chars().take_while(char::is_ascii_alphabetic).collect();
    let factor = match unit.to_ascii_uppercase().as_str() {
        "B" => 1.0,
        "KB" | "K" => 1e3,
        "MB" | "M" => 1e6,
        "GB" | "G" => 1e9,
        "TB" | "T" => 1e12,
        _ => return None,
    };
    Some((number * factor).round() as u64)
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            // Séquence « ESC [ … lettre »
            for next in chars.by_ref() {
                if next.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Espace qu'un nettoyage de Mole libérerait (aperçu, rien n'est supprimé).
fn cleanup(threshold_gb: u32) -> Result<Option<Finding>, String> {
    let MoleState::Installed { path, .. } = detect::detect() else {
        return Err("Mole n'est pas installé".into());
    };
    let out = process::run(&path, &["clean", "--dry-run"], &[("NO_COLOR", "1")]).map_err(|e| e.to_string())?;
    let bytes = parse_potential_space(&out.combined).ok_or("aperçu du nettoyage illisible")?;
    let threshold = u64::from(threshold_gb) * GB;
    if bytes < threshold {
        return Ok(None);
    }
    // Nouvelle alerte seulement quand l'espace récupérable a encore grossi d'un seuil
    let step = bytes / threshold;
    Ok(Some(finding("cleanup", "clean", Vec::new(), Some(bytes), format!("palier {step}"))))
}

/// Fichiers .plist des dossiers LaunchAgents et LaunchDaemons (sans ceux d'Octopus lui-même).
fn launch_plists() -> BTreeSet<String> {
    launch_items::Scope::ALL
        .iter()
        .flat_map(|scope| std::fs::read_dir(scope.directory()).into_iter().flatten().flatten())
        .map(|entry| entry.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("plist"))
        .filter(|p| !p.to_string_lossy().to_lowercase().contains("octopus"))
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Éléments de démarrage apparus depuis le dernier relevé.
fn new_launch_items(runtime: &mut Runtime) -> Result<Option<Finding>, String> {
    let current = launch_plists();
    let Some(baseline) = runtime.launch_baseline.as_mut() else {
        // Premier relevé : tout ce qui existe déjà est connu
        runtime.launch_baseline = Some(current);
        return Ok(None);
    };
    // Un élément supprimé puis remis sera signalé de nouveau
    baseline.retain(|p| current.contains(p));
    let new: Vec<String> = current.difference(baseline).cloned().collect();
    if new.is_empty() {
        return Ok(None);
    }
    let fingerprint = new.join(",");
    let names = new
        .iter()
        .map(|p| std::path::Path::new(p).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| p.clone()))
        .collect();
    Ok(Some(finding("launchItems", "startup", names, None, fingerprint)))
}

/// Les éléments signalés deviennent connus (l'utilisateur a ouvert Éléments de démarrage).
pub fn acknowledge_launch_items(runtime: &mut Runtime) {
    runtime.launch_baseline = Some(launch_plists());
}

/// Mises à jour de macOS et des données de sécurité (serveur d'Apple, 10 à 60 secondes).
fn macos_updates() -> Result<Option<Finding>, String> {
    let mut updates = security::list_updates()?;
    if updates.is_empty() {
        return Ok(None);
    }
    updates.sort_by(|a, b| a.label.cmp(&b.label));
    let fingerprint = updates.iter().map(|u| u.label.as_str()).collect::<Vec<_>>().join(",");
    let titles = updates.into_iter().map(|u| match u.version {
        Some(version) => format!("{} {version}", u.title),
        None => u.title,
    });
    Ok(Some(finding("macos", "security", titles.collect(), None, fingerprint)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn homebrew_menu_details_follow_names() {
        let o = |name: &str, installed: &str, available: &str, pinned: bool| homebrew::Outdated {
            id: format!("formula:{name}"), name: name.into(), kind: homebrew::Kind::Formula,
            installed: installed.into(), available: available.into(), pinned,
        };
        let f = homebrew_finding(vec![o("wget", "1.24", "1.25", false), o("abc", "1", "2", false), o("pinned", "1", "2", true)], &["formula:abc".into()]).unwrap();
        assert_eq!(f.items, ["wget"]);
        assert_eq!(f.details, ["1.24 → 1.25"]);
        assert!(homebrew_finding(vec![o("abc", "1", "2", false)], &["formula:abc".into()]).is_none());
    }

    #[test]
    fn reads_df_output() {
        let out = "Filesystem     1024-blocks      Used Available Capacity iused ifree %iused  Mounted on\n/dev/disk3s5    482797652 247000000 202000000    56%  1  2  0%   /System/Volumes/Data\n";
        assert_eq!(parse_df(out), Some(202_000_000 * 1024));
    }

    #[test]
    fn reads_potential_space() {
        assert_eq!(parse_potential_space("…\n  Potential space: \u{1b}[0;31m4.22GB\u{1b}[0m · 120 items\n"), Some(4_220_000_000));
        assert_eq!(parse_potential_space("Potential space: 3.27GB+"), Some(3_270_000_000));
        assert_eq!(parse_potential_space("Potential space: 512MB"), Some(512_000_000));
        assert_eq!(parse_potential_space("Rien à nettoyer"), None);
    }
}
