//! Construction de la ligne de commande `mo …` depuis le manifeste et les valeurs saisies
//! (portage de CommandInput.swift).
//!
//! C'est Rust qui construit la commande exécutée : la page n'envoie que l'identifiant de la
//! commande et les valeurs des options déclarées dans le manifeste. Toute autre clé est ignorée,
//! et chaque argument est mis entre apostrophes pour zsh.

use super::manifest::{Command, CommandManifest, OptionType};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Valeurs saisies dans la fiche d'une commande.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CommandInput {
    pub toggles: HashMap<String, bool>,
    pub values: HashMap<String, String>,
    pub positional: String,
}

/// Ce que la fiche affiche avant le lancement.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// Arguments de `mo`, sans le binaire.
    pub arguments: Vec<String>,
    /// La commande va réellement modifier le Mac (destructive et sans --dry-run).
    pub live_run: bool,
    /// Une option marquée dangereuse est cochée.
    pub dangerous: bool,
}

#[derive(Debug, PartialEq)]
pub enum InputError {
    UnknownCommand(String),
    UnknownAction(String),
    NotANumber { flag: String, value: String },
}

impl std::fmt::Display for InputError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnknownCommand(id) => write!(f, "Commande inconnue : {id}"),
            Self::UnknownAction(id) => write!(f, "Action inconnue : {id}"),
            Self::NotANumber { flag, value } => write!(f, "{flag} attend un nombre, pas « {value} »"),
        }
    }
}

pub fn find<'a>(manifest: &'a CommandManifest, id: &str) -> Result<&'a Command, InputError> {
    manifest.commands.iter().find(|c| c.id == id).ok_or_else(|| InputError::UnknownCommand(id.into()))
}

/// Arguments à passer à `mo`, dans l'ordre : argv, options cochées ou remplies, positionnel.
pub fn arguments(command: &Command, input: &CommandInput) -> Result<Vec<String>, InputError> {
    let mut args = command.argv.clone();
    for option in command.options.iter().flatten() {
        match option.kind {
            OptionType::Toggle => {
                if input.toggles.get(&option.flag) == Some(&true) {
                    args.push(option.flag.clone());
                }
            }
            OptionType::Path | OptionType::Number | OptionType::Text => {
                let value = input.values.get(&option.flag).map(|v| v.trim()).unwrap_or("");
                if value.is_empty() {
                    continue;
                }
                if option.kind == OptionType::Number && value.replace(',', ".").parse::<f64>().is_err() {
                    return Err(InputError::NotANumber { flag: option.flag.clone(), value: value.into() });
                }
                args.push(option.flag.clone());
                args.push(value.to_string());
            }
        }
    }
    let positional = input.positional.trim();
    if let Some(spec) = &command.positional {
        if !positional.is_empty() {
            if spec.multiple == Some(true) {
                args.extend(positional.split_whitespace().map(str::to_string));
            } else {
                args.push(positional.to_string());
            }
        }
    }
    Ok(args)
}

/// Arguments d'une action raccourcie (liste blanche, sous-commande…), telle que déclarée.
pub fn action_arguments(command: &Command, action_id: &str) -> Result<Vec<String>, InputError> {
    command
        .actions
        .iter()
        .flatten()
        .find(|a| a.id == action_id)
        .map(|a| a.argv.clone())
        .ok_or_else(|| InputError::UnknownAction(action_id.into()))
}

pub fn has_dangerous_option(command: &Command, input: &CommandInput) -> bool {
    command
        .options
        .iter()
        .flatten()
        .any(|o| o.danger == Some(true) && input.toggles.get(&o.flag) == Some(&true))
}

pub fn is_live_run(command: &Command, input: &CommandInput) -> bool {
    if command.destructive != Some(true) {
        return false;
    }
    let has_dry_run = command.options.iter().flatten().any(|o| o.flag == "--dry-run");
    !has_dry_run || input.toggles.get("--dry-run") != Some(&true)
}

pub fn preview(command: &Command, input: &CommandInput) -> Result<Preview, InputError> {
    Ok(Preview {
        arguments: arguments(command, input)?,
        live_run: is_live_run(command, input),
        dangerous: has_dangerous_option(command, input),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mole::manifest;

    fn command(id: &str) -> Command {
        let m = manifest::bundled().unwrap();
        find(&m, id).unwrap().clone()
    }

    fn input(toggles: &[(&str, bool)], values: &[(&str, &str)], positional: &str) -> CommandInput {
        CommandInput {
            toggles: toggles.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
            values: values.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
            positional: positional.into(),
        }
    }

    #[test]
    fn dry_run_is_a_preview() {
        let clean = command("clean");
        let i = input(&[("--dry-run", true)], &[], "");
        assert_eq!(arguments(&clean, &i).unwrap(), vec!["clean", "--dry-run"]);
        assert!(!is_live_run(&clean, &i));
    }

    #[test]
    fn unchecking_dry_run_is_a_live_run() {
        let clean = command("clean");
        let i = input(&[("--dry-run", false)], &[], "");
        assert_eq!(arguments(&clean, &i).unwrap(), vec!["clean"]);
        assert!(is_live_run(&clean, &i));
    }

    #[test]
    fn non_destructive_command_is_never_live() {
        let status = command("status");
        assert!(!is_live_run(&status, &CommandInput::default()));
    }

    #[test]
    fn unknown_flags_are_ignored() {
        let clean = command("clean");
        let i = input(&[("--dry-run", true), ("; rm -rf ~", true)], &[("--evil", "x")], "");
        assert_eq!(arguments(&clean, &i).unwrap(), vec!["clean", "--dry-run"]);
    }

    #[test]
    fn dangerous_option_is_detected() {
        let uninstall = command("uninstall");
        let i = input(&[("--dry-run", true), ("--permanent", true)], &[], "");
        assert!(has_dangerous_option(&uninstall, &i));
    }

    #[test]
    fn multiple_positional_is_split() {
        let uninstall = command("uninstall");
        let i = input(&[("--dry-run", true)], &[], "  Zoom   Slack ");
        assert_eq!(arguments(&uninstall, &i).unwrap(), vec!["uninstall", "--dry-run", "Zoom", "Slack"]);
    }

    #[test]
    fn number_option_is_validated() {
        let status = command("status");
        let ok = input(&[], &[("--proc-cpu-threshold", "80")], "");
        assert_eq!(arguments(&status, &ok).unwrap(), vec!["status", "--proc-cpu-threshold", "80"]);
        let bad = input(&[], &[("--proc-cpu-threshold", "beaucoup")], "");
        assert!(matches!(arguments(&status, &bad), Err(InputError::NotANumber { .. })));
    }

    #[test]
    fn actions_come_from_the_manifest() {
        let clean = command("clean");
        assert_eq!(action_arguments(&clean, "whitelist").unwrap(), vec!["clean", "--whitelist"]);
        assert!(action_arguments(&clean, "inventée").is_err());
    }
}
