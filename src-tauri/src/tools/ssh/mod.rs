//! Gestionnaire SSH (portage de Services/SSH) : clés, ~/.ssh/config, known_hosts, agent.

pub mod config;
pub mod keys;
pub mod known_hosts;

use crate::sys::process;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::OnceLock;

pub fn directory() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".ssh")
}

/// Socket de l'agent SSH du shell de l'utilisateur.
///
/// Une app lancée depuis le Finder ne lit pas ~/.zshrc : si l'agent y est défini (1Password,
/// Secretive, gpg-agent…), elle ne le voit pas. On le demande donc une fois à un zsh interactif.
pub fn agent_socket() -> Option<String> {
    static CACHED: OnceLock<Option<String>> = OnceLock::new();
    CACHED.get_or_init(|| {
        const MARKER: &str = "__OCTOPUS__";
        let from_shell = process::run("/bin/zsh", &["-l", "-i", "-c", &format!("printf '{MARKER}%s' \"$SSH_AUTH_SOCK\"")], &[]).ok()
            // Le profil peut afficher du texte au démarrage : on ne garde que ce qui suit le repère
            .and_then(|out| out.stdout.rsplit_once(MARKER).map(|(_, s)| s.trim().to_string()))
            .filter(|s| !s.is_empty());
        // Sinon, celui de l'environnement de l'app (agent de macOS)
        from_shell.or_else(|| std::env::var("SSH_AUTH_SOCK").ok().filter(|s| !s.is_empty()))
    }).clone()
}

/// Variables d'environnement à passer à ssh, ssh-add…
pub fn agent_env() -> Vec<(&'static str, String)> {
    agent_socket().map(|s| vec![("SSH_AUTH_SOCK", s)]).unwrap_or_default()
}

pub fn run_with_agent(program: &str, args: &[&str]) -> std::io::Result<process::Output> {
    let env = agent_env();
    let refs: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
    process::run(program, args, &refs)
}

/// Préfixe d'une ligne de commande du terminal intégré : le même agent que le shell interactif.
pub fn terminal_prefix() -> String {
    agent_socket().map(|s| format!("export SSH_AUTH_SOCK={}; ", process::shell_quote(&s))).unwrap_or_default()
}

// ---- 1Password ----

pub const ONE_PASSWORD_ID: &str = "com.1password.1password";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OnePassword {
    /// L'agent configuré n'est pas celui de 1Password : rien à afficher.
    NotUsed,
    AppNotRunning,
    /// App lancée, mais l'agent ne répond pas (désactivé dans les réglages, ou en démarrage).
    AgentUnavailable,
    Active { key_count: usize },
}

/// L'agent de 1Password ne fonctionne que pendant que l'app tourne ; sinon le socket existe
/// toujours mais refuse les connexions.
pub fn one_password() -> OnePassword {
    let socket = agent_socket().unwrap_or_default();
    let config = std::fs::read_to_string(directory().join("config")).unwrap_or_default();
    if !socket.to_lowercase().contains("1password") && !config.to_lowercase().contains("com.1password") {
        return OnePassword::NotUsed;
    }
    let running = process::run("/usr/bin/pgrep", &["-x", "1Password"], &[]).map(|o| o.success).unwrap_or(false);
    if !running { return OnePassword::AppNotRunning; }
    // Le socket de 1Password, même si le shell en utilise un autre (IdentityAgent dans la config)
    let home = std::env::var("HOME").unwrap_or_default();
    let sock = format!("{home}/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock");
    match process::run("/usr/bin/ssh-add", &["-l"], &[("SSH_AUTH_SOCK", &sock)]) {
        Ok(o) if o.code == Some(0) => OnePassword::Active { key_count: o.stdout.lines().filter(|l| !l.trim().is_empty()).count() },
        Ok(o) if o.code == Some(1) => OnePassword::Active { key_count: 0 },
        _ => OnePassword::AgentUnavailable,
    }
}

pub fn uses_one_password(config_text: &str) -> bool {
    agent_socket().map(|s| s.to_lowercase().contains("1password")).unwrap_or(false)
        || config_text.contains("2BUA8C4S2C.com.1password")
}

/// Nom de fichier dans ~/.ssh : lettres, chiffres, « . », « - », « _ », sans « .. » ni « / ».
pub fn valid_file_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 100 && !name.starts_with('.') && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// Texte sur une ligne (commentaire de clé…).
pub fn single_line(text: &str) -> bool {
    !text.contains(['\n', '\r', '\0'])
}
