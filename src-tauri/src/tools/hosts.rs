//! Éditeur de /etc/hosts (portage de HostsFile/HostsStore). Les lignes qui ne sont pas des
//! entrées (commentaires, lignes vides) sont gardées telles quelles, et une entrée inchangée
//! est réécrite à l'identique.

use crate::sys::{privileged, process};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;

pub const PATH: &str = "/etc/hosts";
pub const BACKUP: &str = "/etc/hosts.octopus-backup";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Numéro de la ligne dans le fichier lu ; absent pour une nouvelle entrée.
    pub id: Option<usize>,
    pub address: String,
    pub names: String,
    pub comment: String,
    pub enabled: bool,
}

impl Entry {
    /// Entrées par défaut de macOS : à ne pas modifier.
    pub fn is_system(&self) -> bool {
        self.names.split_whitespace().any(|n| n == "localhost" || n == "broadcasthost")
    }

    fn line(&self) -> String {
        let mut line = format!("{}{}\t{}", if self.enabled { "" } else { "#" }, self.address.trim(),
                               self.names.split_whitespace().collect::<Vec<_>>().join(" "));
        let note = self.comment.trim();
        if !note.is_empty() { line += &format!("\t# {note}"); }
        line
    }

    fn same(&self, other: &Entry) -> bool {
        self.address == other.address && self.names == other.names && self.comment == other.comment && self.enabled == other.enabled
    }
}

/// Adresse IPv4 ou IPv6, éventuellement suivie d'une zone (« fe80::1%lo0 »).
pub fn is_ip(text: &str) -> bool {
    let bare = text.split_once('%').map(|(a, _)| a).unwrap_or(text);
    bare.parse::<IpAddr>().is_ok()
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 253
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn validate(entry: &Entry) -> Result<(), String> {
    if !is_ip(entry.address.trim()) { return Err(format!("« {} » n'est pas une adresse IP.", entry.address.trim())); }
    let names: Vec<&str> = entry.names.split_whitespace().collect();
    if names.is_empty() { return Err("Indique au moins un nom.".into()); }
    if let Some(bad) = names.iter().find(|n| !valid_name(n)) { return Err(format!("« {bad} » n'est pas un nom valide.")); }
    if entry.comment.contains(['\n', '\r']) { return Err("Le commentaire tient sur une ligne.".into()); }
    Ok(())
}

pub fn parse_entry(line: &str) -> Option<Entry> {
    let mut body = line.trim();
    let mut enabled = true;
    if body.starts_with('#') {
        enabled = false;
        body = body.trim_start_matches('#').trim();
    }
    let mut comment = String::new();
    if let Some(hash) = body.find('#') {
        comment = body[hash + 1..].trim().to_string();
        body = &body[..hash];
    }
    let fields: Vec<&str> = body.split_whitespace().collect();
    // Un commentaire ordinaire ne commence pas par une adresse IP
    if fields.len() < 2 || !is_ip(fields[0]) { return None; }
    Some(Entry { id: None, address: fields[0].into(), names: fields[1..].join(" "), comment, enabled })
}

fn lines(text: &str) -> Vec<&str> {
    let mut lines: Vec<&str> = text.split('\n').collect();
    if lines.last() == Some(&"") { lines.pop(); }
    lines
}

pub fn entries(text: &str) -> Vec<Entry> {
    lines(text).iter().enumerate()
        .filter_map(|(i, l)| parse_entry(l).map(|e| Entry { id: Some(i), ..e }))
        .collect()
}

/// Applique les entrées modifiées au texte lu : une entrée absente de `edited` est supprimée,
/// une entrée sans `id` est ajoutée à la fin.
pub fn apply(text: &str, edited: &[Entry]) -> Result<String, String> {
    for e in edited { validate(e)?; }
    let original = lines(text);
    let mut out: Vec<String> = Vec::new();
    for (i, line) in original.iter().enumerate() {
        match parse_entry(line) {
            None => out.push(line.to_string()),
            Some(before) => match edited.iter().find(|e| e.id == Some(i)) {
                Some(after) if after.same(&before) => out.push(line.to_string()),
                Some(_) if before.is_system() => return Err(format!("L'entrée « {} » de macOS ne peut pas être modifiée.", before.names)),
                Some(after) => out.push(after.line()),
                None if before.is_system() => return Err(format!("L'entrée « {} » de macOS ne peut pas être supprimée.", before.names)),
                None => {}
            },
        }
    }
    out.extend(edited.iter().filter(|e| e.id.is_none()).map(Entry::line));
    Ok(out.join("\n") + "\n")
}

/// En mode texte : le fichier doit garder « localhost », sans quoi des apps cessent de fonctionner.
pub fn check_text(text: &str) -> Result<(), String> {
    if text.contains('\0') { return Err("Texte invalide.".into()); }
    let ok = entries(text).iter().any(|e| e.enabled && e.names.split_whitespace().any(|n| n == "localhost"));
    if ok { Ok(()) } else { Err("Le fichier doit garder une entrée « localhost » active.".into()) }
}

pub fn read() -> Result<String, String> {
    std::fs::read_to_string(PATH).map_err(|e| e.to_string())
}

/// Écrit /etc/hosts avec les droits administrateur, après une copie de secours, puis vide le
/// cache DNS. `base` est le texte lu par la page : si le fichier a changé depuis, on refuse.
pub fn save(base: &str, text: &str) -> Result<(), String> {
    check_text(text)?;
    if read()? != base { return Err("/etc/hosts a été modifié entre-temps : recharge-le avant d'enregistrer.".into()); }
    let temporary = std::env::temp_dir().join(format!("octopus-hosts-{}", std::process::id()));
    std::fs::write(&temporary, text).map_err(|e| e.to_string())?;
    let result = privileged::run(&[
        format!("/bin/cp {PATH} {BACKUP}"),
        // « cat > » garde le propriétaire et les permissions du fichier
        format!("/bin/cat {} > {PATH}", process::shell_quote(&temporary.to_string_lossy())),
        "/usr/bin/dscacheutil -flushcache".into(),
        "/usr/bin/killall -HUP mDNSResponder".into(),
    ].join(" && "));
    let _ = std::fs::remove_file(&temporary);
    result.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "##\n# Host Database\n##\n127.0.0.1\tlocalhost\n255.255.255.255\tbroadcasthost\n::1             localhost\n#10.0.0.5  nas.local nas   # le NAS\n";

    #[test]
    fn parse_and_roundtrip() {
        let list = entries(SAMPLE);
        assert_eq!(list.len(), 4);
        let nas = &list[3];
        assert_eq!((nas.id, nas.enabled, nas.names.as_str(), nas.comment.as_str()), (Some(6), false, "nas.local nas", "le NAS"));
        // Rien de changé : texte identique, espaces d'origine compris
        assert_eq!(apply(SAMPLE, &list).unwrap(), SAMPLE);
        assert!(is_ip("fe80::1%lo0") && !is_ip("nas.local"));
    }

    #[test]
    fn edits() {
        let mut list = entries(SAMPLE);
        list[3].enabled = true;
        list.push(Entry { id: None, address: "0.0.0.0".into(), names: "ads.example.com".into(), comment: String::new(), enabled: true });
        let out = apply(SAMPLE, &list).unwrap();
        assert!(out.contains("\n10.0.0.5\tnas.local nas\t# le NAS\n") && out.ends_with("0.0.0.0\tads.example.com\n"));
        // Supprimer localhost ou mettre un nom invalide : refusé
        assert!(apply(SAMPLE, &list[1..]).is_err());
        list[4].names = "bad;name".into();
        assert!(apply(SAMPLE, &list).is_err());
        assert!(check_text("# vide\n").is_err() && check_text(SAMPLE).is_ok());
    }
}
