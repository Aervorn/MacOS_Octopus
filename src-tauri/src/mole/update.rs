//! Mises à jour et installation de Mole (portage de MoleService.swift).

use super::detect::MoleState;
use crate::sys::process::{self, shell_join, shell_quote};

/// Commande zsh de mise à jour, adaptée à la façon dont Mole est installé.
/// Les options de `mo update` (--nightly, --force) n'ont pas d'équivalent Homebrew.
pub fn update_command(state: &MoleState, arguments: &[String]) -> Option<String> {
    match state {
        MoleState::Missing => None,
        MoleState::Installed { brew: Some(brew), .. } => {
            let brew = shell_quote(brew);
            Some(format!("{brew} update && {brew} upgrade mole"))
        }
        MoleState::Installed { path, .. } => {
            let mut all = vec![path.clone()];
            all.extend(arguments.iter().cloned());
            Some(shell_join(&all))
        }
    }
}

/// Commande zsh d'installation de Mole, via Homebrew s'il est présent.
pub fn install_command() -> String {
    ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
        .iter()
        .find(|p| std::path::Path::new(p).exists())
        .map(|brew| format!("{} install mole", shell_quote(brew)))
        .unwrap_or_else(|| "curl -fsSL https://raw.githubusercontent.com/tw93/mole/main/install.sh | bash".into())
}

/// Dernière version publiée sur GitHub (« V1.51.0 » → « 1.51.0 »), par curl : pas de
/// client HTTP à embarquer. Limité à 60 requêtes par heure sans compte : à appeler une fois.
pub fn latest_version() -> Option<String> {
    let out = process::run(
        "/usr/bin/curl",
        &[
            "-fsSL", "--max-time", "10",
            "-H", "Accept: application/vnd.github+json",
            "-A", "Octopus",
            "https://api.github.com/repos/tw93/Mole/releases/latest",
        ],
        &[],
    )
    .ok()
    .filter(|o| o.success)?;
    let json: serde_json::Value = serde_json::from_str(&out.stdout).ok()?;
    super::detect::first_version(json.get("tag_name")?.as_str()?)
}

// La page compare elle-même les versions ; gardé pour les tests et l'étape 9 (mises à jour).
#[allow(dead_code)]
/// Vrai si `latest` est plus récente que `installed` (comparaison numérique, 1.10 > 1.9).
pub fn is_newer(latest: &str, installed: &str) -> bool {
    let parse = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (a, b) = (parse(latest), parse(installed));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_numerically() {
        assert!(is_newer("1.10.0", "1.9.3"));
        assert!(is_newer("1.51.1", "1.51"));
        assert!(!is_newer("1.51.0", "1.51.0"));
        assert!(!is_newer("1.50.9", "1.51.0"));
    }

    #[test]
    fn homebrew_install_updates_with_brew() {
        let state = MoleState::Installed {
            path: "/opt/homebrew/bin/mo".into(),
            version: Some("1.51.0".into()),
            method: "homebrew".into(),
            brew: Some("/opt/homebrew/bin/brew".into()),
        };
        assert_eq!(
            update_command(&state, &["update".into(), "--nightly".into()]).unwrap(),
            "/opt/homebrew/bin/brew update && /opt/homebrew/bin/brew upgrade mole"
        );
    }

    #[test]
    fn script_install_updates_with_mo() {
        let state = MoleState::Installed {
            path: "/Users/moi/.local/bin/mo".into(),
            version: None,
            method: "script".into(),
            brew: None,
        };
        assert_eq!(
            update_command(&state, &["update".into(), "--force".into()]).unwrap(),
            "/Users/moi/.local/bin/mo update --force"
        );
    }
}
