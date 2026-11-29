//! État des réglages que Mole pose sur le Mac (Touch ID pour sudo, complétion du shell),
//! lu comme Mole le vérifie lui-même, sans droits administrateur.

use serde::Serialize;
use std::path::Path;

/// lib/core/sudo.sh (mole_pam_sudo_paths, mole_pam_enables_touchid) : `pam_tid.so` sur une
/// ligne non commentée de sudo_local ou de sudo.
fn pam_enables_touchid(text: &str) -> bool {
    text.lines().any(|line| line.split('#').next().unwrap_or("").contains("pam_tid.so"))
}

pub fn touchid_enabled() -> bool {
    ["/etc/pam.d/sudo_local", "/etc/pam.d/sudo"]
        .iter()
        .any(|f| std::fs::read_to_string(f).is_ok_and(|t| pam_enables_touchid(&t)))
}

/// Ligne posée par `mo completion` (MOLE_COMPLETION_LINE_PATTERN de lib/core/base.sh, simplifié).
fn has_completion_line(text: &str) -> bool {
    text.lines().map(str::trim).any(|l| {
        l == "# Mole shell completion"
            || ["mo completion ", "mole completion "].iter().any(|c| l.contains(c)) && !l.starts_with('#')
    })
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    /// Shells où la complétion est installée (« zsh », « bash », « fish »).
    pub shells: Vec<String>,
    /// Shell de session (variable SHELL), s'il est connu.
    pub login_shell: Option<String>,
}

fn completion_in(home: &Path) -> Vec<String> {
    let file_has = |name: &str| std::fs::read_to_string(home.join(name)).is_ok_and(|t| has_completion_line(&t));
    let mut shells = Vec::new();
    if file_has(".zshrc") {
        shells.push("zsh".to_string());
    }
    if file_has(".bashrc") || file_has(".bash_profile") {
        shells.push("bash".to_string());
    }
    if home.join(".config/fish/completions/mo.fish").is_file() || home.join(".config/fish/completions/mole.fish").is_file() {
        shells.push("fish".to_string());
    }
    shells
}

pub fn completion() -> Completion {
    let home = std::path::PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
    let login_shell = std::env::var("SHELL").ok().and_then(|s| s.rsplit('/').next().map(str::to_string)).filter(|s| !s.is_empty());
    Completion { shells: completion_in(&home), login_shell }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn touchid_line() {
        assert!(pam_enables_touchid("# sudo_local\nauth       sufficient     pam_tid.so\n"));
        assert!(!pam_enables_touchid("#auth sufficient pam_tid.so\nauth include sudo_local\n"));
        assert!(!pam_enables_touchid(""));
    }

    #[test]
    fn completion_line() {
        assert!(has_completion_line("export A=1\n# Mole shell completion\nif output=\"$(mo completion zsh 2>/dev/null)\"; then eval \"$output\"; fi\n"));
        assert!(has_completion_line("eval \"$(mole completion bash)\""));
        assert!(!has_completion_line("# eval \"$(mo completion zsh)\"\nalias mo=mole\n"));
    }

    #[test]
    fn completion_files() {
        let dir = std::env::temp_dir().join(format!("octopus-completion-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".config/fish/completions")).unwrap();
        std::fs::write(dir.join(".zshrc"), "source <(mo completion zsh)\n").unwrap();
        std::fs::write(dir.join(".bashrc"), "alias ll='ls -l'\n").unwrap();
        std::fs::write(dir.join(".config/fish/completions/mo.fish"), "").unwrap();
        assert_eq!(completion_in(&dir), vec!["zsh", "fish"]);
        std::fs::remove_dir_all(&dir).ok();
    }
}
