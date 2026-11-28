//! ~/.ssh/known_hosts : lecture et nettoyage (portage de KnownHostsStore.swift).

use super::directory;
use crate::sys::process;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Numéro de ligne (à partir de 1).
    pub line: usize,
    /// Noms et adresses, ou `null` si la ligne est hachée (HashKnownHosts).
    pub hosts: Option<Vec<String>>,
    pub key_type: String,
    /// « @cert-authority » ou « @revoked », le cas échéant.
    pub marker: Option<String>,
}

pub fn parse_line(line: &str, number: usize) -> Option<Entry> {
    let t = line.trim();
    if t.is_empty() || t.starts_with('#') { return None; }
    let mut fields: Vec<&str> = t.split_whitespace().collect();
    let marker = fields.first().filter(|f| f.starts_with('@')).map(|f| f.to_string());
    if marker.is_some() { fields.remove(0); }
    if fields.len() < 3 { return None; }
    let hosts = (!fields[0].starts_with("|1|")).then(|| fields[0].split(',').map(str::to_string).collect());
    Some(Entry { line: number, hosts, key_type: fields[1].to_string(), marker })
}

pub fn parse(text: &str) -> Vec<Entry> {
    text.split('\n').enumerate().filter_map(|(i, l)| parse_line(l, i + 1)).collect()
}

pub fn path() -> std::path::PathBuf { directory().join("known_hosts") }
pub fn read() -> String { std::fs::read_to_string(path()).unwrap_or_default() }

/// Texte sans les lignes choisies.
pub fn without_lines(text: &str, lines: &[usize]) -> String {
    text.split('\n').enumerate().filter(|(i, _)| !lines.contains(&(i + 1))).map(|(_, l)| l).collect::<Vec<_>>().join("\n")
}

/// Supprime des lignes (une copie est gardée dans known_hosts.old, comme ssh-keygen -R).
pub fn remove_lines(base: &str, lines: &[usize]) -> Result<(), String> {
    let text = read();
    if text != base { return Err("known_hosts a été modifié entre-temps : recharge-le.".into()); }
    std::fs::copy(path(), directory().join("known_hosts.old")).map_err(|e| e.to_string())?;
    std::fs::write(path(), without_lines(&text, lines)).map_err(|e| e.to_string())
}

pub fn valid_host(host: &str) -> bool {
    !host.is_empty() && host.len() <= 255 && !host.starts_with('-')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']'))
}

/// Supprime toutes les clés d'un hôte, y compris les lignes hachées (ssh-keygen -R).
/// Renvoie vrai si des entrées ont été supprimées.
pub fn remove_host(host: &str) -> Result<bool, String> {
    let host = host.trim();
    if !valid_host(host) { return Err(format!("« {host} » n'est pas un nom d'hôte valide.")); }
    let out = process::run("/usr/bin/ssh-keygen", &["-R", host, "-f", &path().to_string_lossy()], &[]).map_err(|e| e.to_string())?;
    if out.combined.contains("updated") { Ok(true) } else if out.success { Ok(false) } else { Err(out.combined.trim().to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_hosts() {
        let text = "github.com,140.82.121.4 ssh-ed25519 AAAA\n|1|abc=|def= ecdsa-sha2-nistp256 AAAA\n# commentaire\n@cert-authority *.lan ssh-rsa AAAA\nbroken\n";
        let e = parse(text);
        assert_eq!(e.len(), 3);
        assert_eq!(e[0].hosts.as_deref(), Some(&["github.com".to_string(), "140.82.121.4".to_string()][..]));
        assert_eq!((e[1].line, e[1].hosts.is_none()), (2, true));
        assert_eq!(e[2].marker.as_deref(), Some("@cert-authority"));
        assert_eq!(without_lines(text, &[1, 4]), "|1|abc=|def= ecdsa-sha2-nistp256 AAAA\n# commentaire\nbroken\n");
        assert!(valid_host("192.168.1.10") && valid_host("[nas]:2222") && !valid_host("-f") && !valid_host("a;b"));
    }
}
