//! Instantanés locaux de Time Machine (portage de SnapshotsStore.swift).
//! macOS les supprime tout seul quand la place manque ; ils comptent dans l'espace « purgeable ».

use crate::sys::{privileged, process};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// « com.apple.TimeMachine.2026-11-06-120015.local »
    pub name: String,
    /// « 2026-11-06-120015 » : identifiant attendu par `tmutil deletelocalsnapshots`.
    pub date_stamp: String,
}

pub fn parse(output: &str) -> Vec<Snapshot> {
    let mut list: Vec<Snapshot> = output.lines().filter_map(|l| {
        let name = l.trim();
        let stamp = name.strip_prefix("com.apple.TimeMachine.")?.strip_suffix(".local")?;
        valid_stamp(stamp).then(|| Snapshot { name: name.into(), date_stamp: stamp.into() })
    }).collect();
    list.sort_by(|a, b| b.date_stamp.cmp(&a.date_stamp));
    list
}

/// « AAAA-MM-JJ-HHMMSS », rien d'autre.
pub fn valid_stamp(stamp: &str) -> bool {
    let b = stamp.as_bytes();
    b.len() == 17 && b.iter().enumerate().all(|(i, c)| if [4, 7, 10].contains(&i) { *c == b'-' } else { c.is_ascii_digit() })
}

pub fn list() -> Result<Vec<Snapshot>, String> {
    let out = process::run("/usr/bin/tmutil", &["listlocalsnapshots", "/"], &[]).map_err(|e| e.to_string())?;
    Ok(parse(&out.stdout))
}

/// Supprime des instantanés (une seule autorisation administrateur pour tous), ou tous si `stamps` est vide.
pub fn delete(stamps: &[String], all: bool) -> Result<(), String> {
    let command = if all {
        "/usr/bin/tmutil deletelocalsnapshots /".to_string()
    } else {
        if stamps.is_empty() || !stamps.iter().all(|s| valid_stamp(s)) {
            return Err("Instantané invalide.".into());
        }
        stamps.iter().map(|s| format!("/usr/bin/tmutil deletelocalsnapshots {s}")).collect::<Vec<_>>().join("; ")
    };
    privileged::run(&command).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshots_are_parsed_newest_first() {
        let out = "Snapshots for disk /:\ncom.apple.TimeMachine.2026-11-05-090000.local\ncom.apple.TimeMachine.2026-11-06-120015.local\nautre chose\n";
        let list = parse(out);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].date_stamp, "2026-11-06-120015");
    }

    #[test]
    fn stamps_are_validated() {
        assert!(valid_stamp("2026-11-06-120015"));
        assert!(!valid_stamp("2026-11-06-120015; rm -rf /"));
        assert!(!valid_stamp("2026-11-06"));
        assert!(delete(&["../../x".into()], false).is_err());
    }
}
