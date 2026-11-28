//! Clés de ~/.ssh et de l'agent (portage de SSHKeyStore.swift).
//!
//! Les opérations qui demandent une phrase de passe (génération, changement de phrase, ajout à
//! l'agent…) passent par le terminal intégré : la phrase de passe ne passe jamais par l'app.

use super::{directory, run_with_agent, single_line, valid_file_name};
use crate::sys::process;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    /// Nom de base, ex. « id_ed25519 ».
    pub name: String,
    pub private_path: Option<String>,
    pub public_path: Option<String>,
    /// « ED25519 », « RSA »…
    pub key_type: Option<String>,
    pub bits: Option<u32>,
    pub fingerprint: Option<String>,
    pub comment: Option<String>,
    /// `null` : inconnu (pas de clé privée, ou illisible).
    pub has_passphrase: Option<bool>,
    pub in_agent: bool,
    pub modified: Option<i64>,
}

impl Key {
    /// Fichier à passer aux outils : la clé privée si elle existe.
    pub fn main_path(&self) -> &str {
        self.private_path.as_deref().or(self.public_path.as_deref()).unwrap_or(&self.name)
    }
}

/// Clé détenue par l'agent (1Password, trousseau…) sans fichier dans ~/.ssh.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentKey {
    pub fingerprint: String,
    pub bits: Option<u32>,
    pub key_type: Option<String>,
    pub comment: Option<String>,
    /// Ligne complète de la clé publique (« ssh-ed25519 AAAA… commentaire »).
    pub public_key: String,
    pub suggested_file_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Keys {
    pub keys: Vec<Key>,
    /// Clés de l'agent qui n'ont pas de fichier correspondant dans ~/.ssh.
    pub agent_only: Vec<AgentKey>,
    pub agent_available: bool,
    pub agent_socket: Option<String>,
    pub default_comment: String,
    /// Chemin de ~/.ssh (pour l'afficher dans le Finder).
    pub directory: String,
}

/// Fichiers de ~/.ssh qui ne sont jamais des clés.
const IGNORED: [&str; 7] = ["config", "known_hosts", "known_hosts.old", "authorized_keys", "authorized_keys2", "environment", "rc"];

/// « 256 SHA256:abc… commentaire (ED25519) »
pub fn parse_fingerprint_line(line: &str) -> Option<(Option<u32>, String, Option<String>, Option<String>)> {
    let mut parts = line.trim().splitn(3, ' ');
    let bits = parts.next()?.parse().ok();
    let fingerprint = parts.next()?.to_string();
    let mut rest = parts.next().unwrap_or("").trim().to_string();
    let mut key_type = None;
    if rest.ends_with(')') {
        if let Some(open) = rest.rfind('(') {
            key_type = Some(rest[open + 1..rest.len() - 1].to_string());
            rest = rest[..open].trim().to_string();
        }
    }
    let comment = (!rest.is_empty() && rest != "no comment").then_some(rest);
    Some((bits, fingerprint, comment, key_type))
}

/// Nom de fichier proposé pour la clé publique d'une clé de l'agent.
pub fn suggested_file_name(comment: Option<&str>) -> String {
    // Accents retirés (« é » → « e »), le reste devient « - »
    let fold = |c: char| match c {
        'à' | 'â' | 'ä' | 'á' | 'ã' => 'a', 'é' | 'è' | 'ê' | 'ë' => 'e', 'î' | 'ï' | 'í' => 'i',
        'ô' | 'ö' | 'ó' | 'õ' => 'o', 'ù' | 'û' | 'ü' | 'ú' => 'u', 'ç' => 'c', 'ñ' => 'n', c => c,
    };
    let base: String = comment.unwrap_or("cle-agent").to_lowercase().chars().map(fold)
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let cleaned = base.split('-').filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
    format!("{}.pub", if cleaned.is_empty() { "cle-agent" } else { &cleaned })
}

/// Les clés privées commencent par « -----BEGIN … PRIVATE KEY----- ».
fn is_private_key(path: &Path) -> bool {
    use std::io::Read;
    let mut head = [0u8; 64];
    let n = std::fs::File::open(path).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
    let head = String::from_utf8_lossy(&head[..n]);
    head.starts_with("-----BEGIN") && head.contains("PRIVATE KEY")
}

fn mtime(path: &Path) -> Option<i64> {
    std::fs::metadata(path).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs() as i64)
}

/// Paires de fichiers de ~/.ssh (sans les détails, rapides à lire).
pub fn find_files() -> Vec<Key> {
    let dir = directory();
    let mut found: HashMap<String, Key> = HashMap::new();
    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if IGNORED.contains(&name.as_str()) || name.starts_with('.') || name.ends_with(".bak") || name.ends_with(".octopus-backup") || !path.is_file() {
            continue;
        }
        let blank = |base: &str| Key { name: base.into(), private_path: None, public_path: None, key_type: None, bits: None,
                                      fingerprint: None, comment: None, has_passphrase: None, in_agent: false, modified: None };
        if let Some(base) = name.strip_suffix(".pub") {
            let key = found.entry(base.into()).or_insert_with(|| blank(base));
            key.public_path = Some(path.to_string_lossy().into_owned());
            key.modified = key.modified.or(mtime(&path));
        } else if is_private_key(&path) {
            let key = found.entry(name.clone()).or_insert_with(|| blank(&name));
            key.private_path = Some(path.to_string_lossy().into_owned());
            key.modified = mtime(&path);
        }
    }
    let mut keys: Vec<Key> = found.into_values().collect();
    keys.sort_by_key(|k| k.name.to_lowercase());
    keys
}

/// Clés chargées dans l'agent ; `None` si l'agent est injoignable.
/// `ssh-add -l` (empreintes) et `ssh-add -L` (clés publiques) listent les clés dans le même ordre.
pub fn agent_identities() -> Option<Vec<AgentKey>> {
    let list = run_with_agent("/usr/bin/ssh-add", &["-l"]).ok()?;
    // Code 1 : agent joignable mais vide ; code 2 : pas d'agent
    match list.code {
        Some(0) => {}
        Some(1) => return Some(Vec::new()),
        _ => return None,
    }
    let publics: Vec<String> = run_with_agent("/usr/bin/ssh-add", &["-L"]).map(|o| o.stdout).unwrap_or_default()
        .lines().filter(|l| l.starts_with("ssh-") || l.starts_with("ecdsa-") || l.starts_with("sk-")).map(str::to_string).collect();
    Some(list.stdout.lines().enumerate().filter_map(|(i, line)| {
        let (bits, fingerprint, comment, key_type) = parse_fingerprint_line(line)?;
        Some(AgentKey {
            suggested_file_name: suggested_file_name(comment.as_deref()),
            fingerprint, bits, key_type, comment,
            public_key: publics.get(i).cloned().unwrap_or_default(),
        })
    }).collect())
}

pub fn default_comment() -> String {
    let user = std::env::var("USER").unwrap_or_default();
    let host = process::run("/usr/sbin/scutil", &["--get", "ComputerName"], &[]).map(|o| o.stdout.trim().to_string()).unwrap_or_default();
    format!("{user}@{}", if host.is_empty() { "mac".to_string() } else { host })
}

pub fn list() -> Keys {
    let mut keys = find_files();
    let agent_thread = std::thread::spawn(agent_identities);
    // ssh-keygen est lent : une clé par fil
    let handles: Vec<_> = keys.iter().map(|k| {
        let (info_path, private) = (k.public_path.clone().unwrap_or_else(|| k.main_path().to_string()), k.private_path.clone());
        std::thread::spawn(move || {
            let info = process::run("/usr/bin/ssh-keygen", &["-l", "-f", &info_path], &[]).ok()
                .filter(|o| o.success).and_then(|o| parse_fingerprint_line(&o.stdout));
            // Avec une phrase de passe vide, ssh-keygen échoue si la clé est protégée
            let passphrase = private.and_then(|p| {
                let t = process::run("/usr/bin/ssh-keygen", &["-y", "-P", "", "-f", &p], &[]).ok()?;
                if t.success { Some(false) } else if t.combined.to_lowercase().contains("passphrase") { Some(true) } else { None }
            });
            (info, passphrase)
        })
    }).collect();
    for (key, handle) in keys.iter_mut().zip(handles) {
        if let Ok((info, passphrase)) = handle.join() {
            if let Some((bits, fingerprint, comment, key_type)) = info {
                key.bits = bits;
                key.fingerprint = Some(fingerprint);
                key.comment = comment;
                key.key_type = key_type;
            }
            key.has_passphrase = passphrase;
        }
    }
    let identities = agent_thread.join().ok().flatten();
    let in_agent: HashSet<String> = identities.iter().flatten().map(|a| a.fingerprint.clone()).collect();
    for key in &mut keys {
        key.in_agent = key.fingerprint.as_ref().is_some_and(|f| in_agent.contains(f));
    }
    let file_fingerprints: HashSet<String> = keys.iter().filter_map(|k| k.fingerprint.clone()).collect();
    Keys {
        agent_available: identities.is_some(),
        agent_only: identities.unwrap_or_default().into_iter().filter(|a| !file_fingerprints.contains(&a.fingerprint)).collect(),
        agent_socket: super::agent_socket(),
        default_comment: default_comment(),
        directory: directory().to_string_lossy().into_owned(),
        keys,
    }
}

/// Retrouve une clé de ~/.ssh par son nom de base (seuls ces fichiers sont manipulés).
pub fn find(name: &str) -> Result<Key, String> {
    find_files().into_iter().find(|k| k.name == name).ok_or_else(|| format!("Clé introuvable : {name}"))
}

pub fn public_key_text(name: &str) -> Result<String, String> {
    let key = find(name)?;
    let path = key.public_path.ok_or("Cette clé n'a pas de clé publique.")?;
    std::fs::read_to_string(path).map(|t| t.trim().to_string()).map_err(|e| e.to_string())
}

pub fn agent_key(fingerprint: &str) -> Result<AgentKey, String> {
    agent_identities().into_iter().flatten().find(|a| a.fingerprint == fingerprint).ok_or_else(|| "Clé introuvable dans l'agent.".into())
}

/// Clé privée et publique à la Corbeille (récupérables).
pub fn move_to_trash(name: &str) -> Result<(), String> {
    let key = find(name)?;
    for path in [key.private_path, key.public_path].into_iter().flatten() {
        crate::disk::trash::move_to_trash(Path::new(&path))?;
    }
    Ok(())
}

/// Enregistre la clé publique d'une clé de l'agent dans ~/.ssh, pour la désigner dans
/// `IdentityFile` (c'est ainsi qu'on choisit une clé précise de 1Password pour un hôte).
pub fn save_agent_public_key(fingerprint: &str, file_name: &str) -> Result<String, String> {
    if !valid_file_name(file_name) || !file_name.ends_with(".pub") { return Err("Nom de fichier invalide.".into()); }
    let key = agent_key(fingerprint)?;
    if key.public_key.is_empty() { return Err("L'agent n'a pas donné la clé publique.".into()); }
    let path = directory().join(file_name);
    if path.exists() { return Err("Un fichier porte déjà ce nom.".into()); }
    std::fs::create_dir_all(directory()).map_err(|e| e.to_string())?;
    std::fs::write(&path, format!("{}\n", key.public_key)).map_err(|e| e.to_string())?;
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

// ---- Commandes du terminal intégré ----

#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyType { Ed25519, Rsa, Ecdsa }

impl KeyType {
    fn keygen(self) -> (&'static str, Option<&'static str>) {
        match self {
            KeyType::Ed25519 => ("ed25519", None),
            KeyType::Rsa => ("rsa", Some("4096")),
            KeyType::Ecdsa => ("ecdsa", Some("521")),
        }
    }
}

pub fn generate_command(key_type: KeyType, file_name: &str, comment: &str, keychain: bool) -> Result<String, String> {
    if !valid_file_name(file_name) || file_name.ends_with(".pub") { return Err("Nom de fichier invalide.".into()); }
    if !single_line(comment) { return Err("Le commentaire tient sur une ligne.".into()); }
    let path = directory().join(file_name);
    if path.exists() || directory().join(format!("{file_name}.pub")).exists() {
        return Err("Une clé porte déjà ce nom : choisis-en un autre.".into());
    }
    let path = path.to_string_lossy().into_owned();
    let (t, bits) = key_type.keygen();
    let mut args: Vec<String> = vec!["/usr/bin/ssh-keygen".into(), "-t".into(), t.into()];
    if let Some(b) = bits { args.extend(["-b".into(), b.into()]); }
    args.extend(["-C".into(), comment.into(), "-f".into(), path.clone()]);
    // ~/.ssh doit exister, en 700, avant que ssh-keygen y écrive
    let mut line = format!("/bin/mkdir -p -m 700 {} && {}", process::shell_quote(&directory().to_string_lossy()), process::shell_join(&args));
    if keychain {
        line += &format!(" && {}", process::shell_join(&["/usr/bin/ssh-add".into(), "--apple-use-keychain".into(), path]));
    }
    Ok(line)
}

/// Commande pour une clé existante de ~/.ssh.
pub fn key_command(action: &str, name: &str, comment: Option<&str>) -> Result<String, String> {
    let key = find(name)?;
    let main = key.main_path().to_string();
    let args: Vec<String> = match action {
        "changePassphrase" => vec!["/usr/bin/ssh-keygen".into(), "-p".into(), "-f".into(), key.private_path.ok_or("Clé privée absente.")?],
        "changeComment" => {
            let comment = comment.unwrap_or("");
            if !single_line(comment) { return Err("Le commentaire tient sur une ligne.".into()); }
            vec!["/usr/bin/ssh-keygen".into(), "-c".into(), "-C".into(), comment.into(), "-f".into(), key.private_path.ok_or("Clé privée absente.")?]
        }
        "addToAgent" => vec!["/usr/bin/ssh-add".into(), "--apple-use-keychain".into(), key.private_path.ok_or("Clé privée absente.")?],
        "removeFromAgent" => vec!["/usr/bin/ssh-add".into(), "-d".into(), key.public_path.unwrap_or(main)],
        _ => return Err(format!("Action inconnue : {action}")),
    };
    Ok(process::shell_join(&args))
}

/// Ajoute une clé publique au ~/.ssh/authorized_keys d'un hôte (mot de passe demandé une fois).
pub fn copy_id_command(public_key_path: &str, destination: &str) -> String {
    if Path::new("/usr/bin/ssh-copy-id").exists() {
        return process::shell_join(&["/usr/bin/ssh-copy-id".into(), "-i".into(), public_key_path.into(), destination.into()]);
    }
    // Repli pour les anciens macOS sans ssh-copy-id
    let remote = "umask 077; mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys";
    format!("/bin/cat {} | /usr/bin/ssh {} {}", process::shell_quote(public_key_path), process::shell_quote(destination), process::shell_quote(remote))
}

/// Fichier temporaire contenant la clé publique d'une clé de l'agent, pour `ssh-copy-id -i`.
pub fn temporary_public_key(fingerprint: &str) -> Result<String, String> {
    let key = agent_key(fingerprint)?;
    let name: String = fingerprint.chars().filter(|c| c.is_ascii_alphanumeric()).take(16).collect();
    let path = std::env::temp_dir().join(format!("octopus-{name}.pub"));
    std::fs::write(&path, format!("{}\n", key.public_key)).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_lines() {
        let (bits, fp, comment, t) = parse_fingerprint_line("256 SHA256:abcDEF yohan@mac (ED25519)\n").unwrap();
        assert_eq!((bits, fp.as_str(), comment.as_deref(), t.as_deref()), (Some(256), "SHA256:abcDEF", Some("yohan@mac"), Some("ED25519")));
        let (_, _, comment, _) = parse_fingerprint_line("4096 SHA256:x no comment (RSA)").unwrap();
        assert_eq!(comment, None);
        let (_, _, comment, t) = parse_fingerprint_line("256 SHA256:y Clé (perso) GitHub (ED25519)").unwrap();
        assert_eq!((comment.as_deref(), t.as_deref()), (Some("Clé (perso) GitHub"), Some("ED25519")));
        assert!(parse_fingerprint_line("").is_none());
    }

    #[test]
    fn names() {
        assert_eq!(suggested_file_name(Some("GitHub — Clé Perso")), "github-cle-perso.pub");
        assert_eq!(suggested_file_name(None), "cle-agent.pub");
        assert!(valid_file_name("id_ed25519") && !valid_file_name("../x") && !valid_file_name(".hidden") && !valid_file_name("-o"));
        assert!(generate_command(KeyType::Ed25519, "../evil", "", false).is_err());
        assert!(generate_command(KeyType::Ed25519, "x", "a\nb", false).is_err());
        assert!(key_command("rm -rf", "nope", None).is_err());
    }
}
