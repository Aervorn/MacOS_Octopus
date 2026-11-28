//! ~/.ssh/config découpé en blocs, sans rien perdre (portage de SSHConfig.swift).
//!
//! Un bloc non modifié est réécrit tel quel (commentaires, indentation, options inconnues
//! compris). Seul un bloc modifié est régénéré, dans une forme standard.

use super::{directory, run_with_agent, single_line};
use crate::sys::process;
use serde::{Deserialize, Serialize};

/// « Mot-clé valeur » ou « Mot-clé=valeur » ; `None` pour un commentaire ou une ligne vide.
/// Renvoie le mot-clé tel qu'écrit et la valeur (guillemets retirés).
pub fn directive(line: &str) -> Option<(String, String)> {
    let t = line.trim();
    if t.is_empty() || t.starts_with('#') { return None; }
    let Some(sep) = t.find([' ', '\t', '=']) else { return Some((t.to_string(), String::new())) };
    let mut value = t[sep + 1..].trim_matches([' ', '\t', '=']).to_string();
    if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') { value = value[1..value.len() - 1].to_string(); }
    Some((t[..sep].to_string(), value))
}

/// Champs modifiables d'un hôte. Les options sans champ dédié sont gardées en texte libre.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Form {
    pub host: String,
    pub host_name: String,
    pub user: String,
    pub port: String,
    pub identity_file: String,
    pub proxy_jump: String,
    pub identities_only: bool,
    pub add_keys_to_agent: bool,
    pub use_keychain: bool,
    /// Autres lignes du bloc (options, commentaires), réécrites telles quelles.
    pub other_lines: String,
}

const INDENT: &str = "    ";

impl Form {
    pub fn from_lines(header: &str, lines: &[String]) -> Form {
        let mut f = Form { host: header.to_string(), ..Form::default() };
        let mut others: Vec<String> = Vec::new();
        for line in lines {
            let Some((keyword, value)) = directive(line) else { others.push(line.trim().to_string()); continue };
            let yes = value.eq_ignore_ascii_case("yes");
            match keyword.to_lowercase().as_str() {
                "hostname" if f.host_name.is_empty() => f.host_name = value,
                "user" if f.user.is_empty() => f.user = value,
                "port" if f.port.is_empty() => f.port = value,
                "identityfile" if f.identity_file.is_empty() => f.identity_file = value,
                "proxyjump" if f.proxy_jump.is_empty() => f.proxy_jump = value,
                "identitiesonly" => f.identities_only = yes,
                "addkeystoagent" => f.add_keys_to_agent = yes,
                "usekeychain" => f.use_keychain = yes,
                _ => others.push(line.trim().to_string()),
            }
        }
        // Les lignes vides de fin de bloc ne sont que de l'espacement
        while others.last().is_some_and(|l| l.is_empty()) { others.pop(); }
        f.other_lines = others.join("\n");
        f
    }

    pub fn validate(&self) -> Result<(), String> {
        let fields = [&self.host, &self.host_name, &self.user, &self.port, &self.identity_file, &self.proxy_jump];
        if fields.iter().any(|f| !single_line(f)) { return Err("Chaque champ tient sur une ligne.".into()); }
        if self.host.trim().is_empty() { return Err("Indique l'alias de l'hôte.".into()); }
        let host_name = self.host_name.trim();
        if !host_name.is_empty() && !valid_host_name(host_name) {
            return Err(format!("Adresse invalide : {host_name}"));
        }
        if self.user.trim().contains(char::is_whitespace) { return Err("Le nom d'utilisateur ne contient pas d'espace.".into()); }
        if !self.port.trim().is_empty() && self.port.trim().parse::<u16>().map_or(true, |p| p == 0) {
            return Err(format!("Port invalide : {}", self.port.trim()));
        }
        // Une ligne « Host » ou « Match » ouvrirait un nouveau bloc au milieu de celui-ci
        if let Some(bad) = self.other_lines.lines().filter_map(directive).find(|(k, _)| k.eq_ignore_ascii_case("host") || k.eq_ignore_ascii_case("match")) {
            return Err(format!("« {} » n'a pas sa place dans « Autres options » : ajoute plutôt un hôte.", bad.0));
        }
        if self.other_lines.contains('\0') { return Err("Texte invalide.".into()); }
        Ok(())
    }

    pub fn lines(&self) -> Vec<String> {
        let mut lines = vec![format!("Host {}", self.host.trim())];
        let mut add = |keyword: &str, value: &str| {
            let value = value.trim();
            if value.is_empty() { return; }
            // Les chemins avec espaces doivent être entre guillemets
            let quoted = if value.contains(' ') && !value.starts_with('"') { format!("\"{value}\"") } else { value.to_string() };
            lines.push(format!("{INDENT}{keyword} {quoted}"));
        };
        add("HostName", &self.host_name);
        add("User", &self.user);
        add("Port", &self.port);
        add("IdentityFile", &self.identity_file);
        add("ProxyJump", &self.proxy_jump);
        if self.identities_only { lines.push(format!("{INDENT}IdentitiesOnly yes")); }
        if self.add_keys_to_agent { lines.push(format!("{INDENT}AddKeysToAgent yes")); }
        if self.use_keychain { lines.push(format!("{INDENT}UseKeychain yes")); }
        lines.extend(self.other_lines.lines().map(str::trim).filter(|l| !l.is_empty()).map(|l| format!("{INDENT}{l}")));
        lines.push(String::new());
        lines
    }
}

/// HostName : nom de machine, IPv4 ou IPv6. Les jetons de ssh (« %h ») sont acceptés.
/// Une suite de quatre nombres doit être une IPv4 valide (« 192.168.1.380 » est refusé).
pub fn valid_host_name(text: &str) -> bool {
    if text.len() > 253 || text.starts_with('-') { return false; }
    if !text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '%' | '[' | ']')) { return false; }
    let looks_ipv4 = text.split('.').count() == 4 && text.chars().all(|c| c.is_ascii_digit() || c == '.');
    if looks_ipv4 { return text.parse::<std::net::Ipv4Addr>().is_ok(); }
    if text.contains(':') && !text.contains('%') {
        return text.trim_matches(['[', ']']).parse::<std::net::Ipv6Addr>().is_ok();
    }
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    /// Position dans le fichier lu.
    pub id: usize,
    pub is_match: bool,
    /// Motifs : « github.com », « *.lan homelab »…
    pub header: String,
    #[serde(skip)]
    pub raw_lines: Vec<String>,
    pub raw_text: String,
    pub form: Form,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFile {
    /// Lignes avant le premier bloc (options globales, Include…), conservées telles quelles.
    pub preamble: Vec<String>,
    pub blocks: Vec<Block>,
}

fn lines_of(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
    if lines.last().is_some_and(|l| l.is_empty()) { lines.pop(); }
    lines
}

pub fn parse(text: &str) -> ConfigFile {
    let mut preamble = Vec::new();
    let mut blocks: Vec<Block> = Vec::new();
    for line in lines_of(text) {
        match directive(&line) {
            Some((k, v)) if k.eq_ignore_ascii_case("host") || k.eq_ignore_ascii_case("match") => blocks.push(Block {
                id: blocks.len(), is_match: k.eq_ignore_ascii_case("match"), header: v,
                raw_lines: vec![line], raw_text: String::new(), form: Form::default(),
            }),
            _ if blocks.is_empty() => preamble.push(line),
            _ => blocks.last_mut().unwrap().raw_lines.push(line),
        }
    }
    for b in &mut blocks {
        b.raw_text = b.raw_lines.join("\n");
        b.form = Form::from_lines(&b.header, &b.raw_lines[1..]);
    }
    ConfigFile { preamble, blocks }
}

/// Un bloc voulu par la page : un bloc lu (`id`), éventuellement modifié (`form`), ou un nouveau.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockEdit {
    pub id: Option<usize>,
    pub form: Option<Form>,
}

/// Reconstruit le fichier dans l'ordre voulu. Un bloc absent est supprimé.
pub fn apply(text: &str, edits: &[BlockEdit]) -> Result<String, String> {
    let file = parse(text);
    let mut lines = file.preamble.clone();
    let mut last_generated = false;
    for edit in edits {
        last_generated = false;
        let original = match edit.id {
            Some(id) => Some(file.blocks.get(id).ok_or("Bloc inconnu : recharge le fichier.")?),
            None => None,
        };
        match (&edit.form, original) {
            // Formulaire identique à ce qui a été lu : le bloc reste tel quel
            (Some(form), Some(b)) if *form == b.form && form.host.trim() == b.header => lines.extend(b.raw_lines.iter().cloned()),
            (Some(_), Some(b)) if b.is_match => return Err("Les blocs « Match » ne se modifient pas ici.".into()),
            (Some(form), _) => {
                form.validate()?;
                // Une ligne vide avant un nouveau bloc, s'il n'y en a pas déjà
                if lines.last().is_some_and(|l| !l.trim().is_empty()) { lines.push(String::new()); }
                lines.extend(form.lines());
                last_generated = true;
            }
            (None, Some(b)) => lines.extend(b.raw_lines.iter().cloned()),
            (None, None) => return Err("Bloc vide.".into()),
        }
    }
    // Un bloc régénéré finit par une ligne vide (séparation) : inutile en fin de fichier
    if last_generated && lines.last().is_some_and(|l| l.is_empty()) { lines.pop(); }
    Ok(lines.join("\n") + "\n")
}

pub fn path() -> std::path::PathBuf { directory().join("config") }

pub fn read() -> String { std::fs::read_to_string(path()).unwrap_or_default() }

/// Écrit le fichier après en avoir gardé une copie (config.octopus-backup). `base` est le texte
/// lu par la page : si le fichier a changé depuis, on refuse.
pub fn save(base: &str, text: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    if read() != base { return Err("~/.ssh/config a été modifié entre-temps : recharge-le avant d'enregistrer.".into()); }
    let dir = directory();
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    if path().exists() {
        std::fs::copy(path(), dir.join("config.octopus-backup")).map_err(|e| e.to_string())?;
    }
    // Écriture atomique : fichier temporaire puis renommage
    let tmp = dir.join(".config.octopus-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    // ssh refuse un fichier de configuration lisible par les autres utilisateurs
    std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path()).map_err(|e| e.to_string())
}

/// Un seul alias sans joker : utilisable directement avec `ssh alias`.
pub fn is_concrete(header: &str) -> bool {
    let patterns: Vec<&str> = header.split_whitespace().collect();
    patterns.len() == 1 && !header.contains(['*', '?', '!'])
}

/// Alias de ~/.ssh/config tel qu'enregistré (les tests et envois n'acceptent que ceux-là).
pub fn saved_alias(alias: &str) -> Result<String, String> {
    parse(&read()).blocks.iter().find(|b| !b.is_match && is_concrete(&b.header) && b.header == alias)
        .map(|b| b.header.clone()).ok_or_else(|| format!("« {alias} » n'est pas un hôte enregistré de ~/.ssh/config."))
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Test {
    Success,
    AuthenticationFailed,
    /// Serveur joignable, mais l'agent (1Password) attend une validation par Touch ID qu'une
    /// connexion non interactive ne peut pas obtenir.
    NeedsAgentApproval,
    HostKeyProblem,
    Unreachable { reason: String },
}

pub fn interpret_test(success: bool, output: &str, one_password: bool) -> Test {
    if success { return Test::Success; }
    if output.contains("Permission denied") || output.contains("Too many authentication failures") {
        return if one_password { Test::NeedsAgentApproval } else { Test::AuthenticationFailed };
    }
    if output.contains("Host key verification failed") || output.contains("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        return Test::HostKeyProblem;
    }
    let reason = output.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").replace("ssh: ", "");
    Test::Unreachable { reason: reason.trim().to_string() }
}

/// Connexion non interactive (sans mot de passe ni question) qui se referme aussitôt.
pub fn test(alias: &str) -> Result<Test, String> {
    let alias = saved_alias(alias)?;
    let out = run_with_agent("/usr/bin/ssh", &["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes", "--", &alias, "exit"])
        .map_err(|e| e.to_string())?;
    Ok(interpret_test(out.success, &out.combined, super::uses_one_password(&read())))
}

/// Connexion interactive dans le terminal : affiche les questions et les erreurs de ssh.
pub fn interactive_test_command(alias: &str) -> Result<String, String> {
    let alias = saved_alias(alias)?;
    Ok(process::shell_join(&["/usr/bin/ssh".into(), "-o".into(), "ConnectTimeout=6".into(), "--".into(), alias, "echo Connexion réussie".into()]))
}

/// Destination libre pour l'envoi d'une clé : « utilisateur@adresse » ou « adresse ».
pub fn valid_destination(text: &str) -> bool {
    !text.is_empty() && text.len() <= 255 && !text.starts_with('-')
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '@' | ':' | '[' | ']'))
        && text.matches('@').count() <= 1
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "Include ~/.orbstack/ssh/config\n\nHost github.com\n  User git\n  # perso\n  IdentityFile ~/.ssh/id_ed25519\n\nHost nas\n\tHostName 192.168.1.10\n\tPort=2222\n\tServerAliveInterval 60\n\nHost *\n    AddKeysToAgent yes\n    UseKeychain yes\n";

    #[test]
    fn parse_keeps_everything() {
        let f = parse(SAMPLE);
        assert_eq!(f.preamble, ["Include ~/.orbstack/ssh/config", ""]);
        assert_eq!(f.blocks.len(), 3);
        let nas = &f.blocks[1].form;
        assert_eq!((nas.host_name.as_str(), nas.port.as_str(), nas.other_lines.as_str()), ("192.168.1.10", "2222", "ServerAliveInterval 60"));
        assert!(f.blocks[2].form.use_keychain);
        let unchanged: Vec<BlockEdit> = f.blocks.iter().map(|b| BlockEdit { id: Some(b.id), form: Some(b.form.clone()) }).collect();
        assert_eq!(apply(SAMPLE, &unchanged).unwrap(), SAMPLE);
    }

    #[test]
    fn edits_and_validation() {
        let f = parse(SAMPLE);
        let mut nas = f.blocks[1].form.clone();
        nas.user = "yohan".into();
        let new = Form { host: "pi".into(), host_name: "10.0.0.2".into(), ..Form::default() };
        // Ordre changé, « Host * » supprimé, un nouveau bloc
        let edits = vec![
            BlockEdit { id: Some(1), form: Some(nas) },
            BlockEdit { id: Some(0), form: None },
            BlockEdit { id: None, form: Some(new) },
        ];
        let out = apply(SAMPLE, &edits).unwrap();
        assert!(out.starts_with("Include ~/.orbstack/ssh/config\n\nHost nas\n    HostName 192.168.1.10\n    User yohan\n    Port 2222\n    ServerAliveInterval 60\n\nHost github.com\n  User git\n  # perso\n"));
        assert!(out.ends_with("Host pi\n    HostName 10.0.0.2\n") && !out.contains("Host *"));
        let bad = |f: Form| apply(SAMPLE, &[BlockEdit { id: None, form: Some(f) }]).is_err();
        assert!(bad(Form { host: "x".into(), port: "99999".into(), ..Form::default() }));
        assert!(bad(Form { host: "x".into(), other_lines: "Host evil".into(), ..Form::default() }));
        assert!(bad(Form { host: "x\nHost y".into(), ..Form::default() }));
        assert!(bad(Form::default()));
        assert!(bad(Form { host: "x".into(), host_name: "192.168.1.380".into(), ..Form::default() }));
        assert!(bad(Form { host: "x".into(), host_name: "nas local".into(), ..Form::default() }));
        assert!(bad(Form { host: "x".into(), user: "yo han".into(), ..Form::default() }));
        assert!(valid_host_name("192.168.1.38") && valid_host_name("nas.local") && valid_host_name("fe80::1") && valid_host_name("%h.lan"));
        assert!(!valid_host_name("fe80::zz") && !valid_host_name("-oProxyCommand"));
    }

    #[test]
    fn tests_and_destinations() {
        assert_eq!(interpret_test(false, "git@github.com: Permission denied (publickey).", false), Test::AuthenticationFailed);
        assert_eq!(interpret_test(false, "Permission denied", true), Test::NeedsAgentApproval);
        assert_eq!(interpret_test(false, "ssh: connect to host nas port 22: Operation timed out\n", false), Test::Unreachable { reason: "connect to host nas port 22: Operation timed out".into() });
        assert!(valid_destination("yohan@192.168.1.10") && valid_destination("[fe80::1]"));
        assert!(!valid_destination("-oProxyCommand=x") && !valid_destination("a b") && !valid_destination("a@b@c"));
        assert!(is_concrete("nas") && !is_concrete("*.lan") && !is_concrete("a b"));
    }
}
