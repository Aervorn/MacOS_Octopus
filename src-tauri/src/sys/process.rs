//! Lancement de programmes courts et non interactifs (équivalent de SystemCommand.swift).
//!
//! Les commandes longues ou interactives passeront par le terminal intégré (PTY, étape 2).

use std::process::{Command, Stdio};

#[allow(dead_code)] // `combined` et shell_join servent à l'étape 2 (terminal, outils système)
pub struct Output {
    pub success: bool,
    /// Code de sortie (`None` si le programme a été tué par un signal).
    pub code: Option<i32>,
    /// Sortie standard seule.
    pub stdout: String,
    /// Sortie standard puis sortie d'erreur : plusieurs outils répondent sur stderr.
    pub combined: String,
}

/// Lance `program` avec `args`, entrée fermée, langue forcée en anglais pour que les
/// sorties restent analysables quelle que soit la langue du Mac.
pub fn run(program: &str, args: &[&str], extra_env: &[(&str, &str)]) -> std::io::Result<Output> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .env("LANG", "en_US.UTF-8")
        .env("LC_ALL", "en_US.UTF-8");
    for (key, value) in extra_env {
        command.env(key, value);
    }
    let out = command.output()?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let mut combined = stdout.clone();
    combined.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok(Output { success: out.status.success(), code: out.status.code(), stdout, combined })
}

/// Met un argument entre apostrophes pour zsh : `it's` devient `'it'\''s'` (comme Shell.quote).
pub fn shell_quote(argument: &str) -> String {
    let safe = !argument.is_empty()
        && argument.chars().all(|c| c.is_alphanumeric() || "-_./=:@%+,~".contains(c));
    if safe {
        argument.to_string()
    } else {
        format!("'{}'", argument.replace('\'', "'\\''"))
    }
}

pub fn shell_join(arguments: &[String]) -> String {
    arguments.iter().map(|a| shell_quote(a)).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quote_leaves_simple_arguments() {
        assert_eq!(shell_quote("--dry-run"), "--dry-run");
        assert_eq!(shell_quote("/opt/homebrew/bin/mo"), "/opt/homebrew/bin/mo");
    }

    #[test]
    fn quote_escapes_spaces_and_apostrophes() {
        assert_eq!(shell_quote("Mon App"), "'Mon App'");
        assert_eq!(shell_quote("it's"), "'it'\\''s'");
        assert_eq!(shell_quote(""), "''");
    }

    #[test]
    fn join_quotes_each_argument() {
        let args = vec!["uninstall".to_string(), "Google Chrome".to_string()];
        assert_eq!(shell_join(&args), "uninstall 'Google Chrome'");
    }
}
