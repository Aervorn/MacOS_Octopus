//! Outils natifs d'Octopus (portage des services Swift).

pub mod commands;
pub mod default_apps;
pub mod homebrew;
pub mod hosts;
pub mod inspector;
pub mod launch_items;
pub mod login_items;
pub mod netinfo;
pub mod network;
pub mod ports;
pub mod security;
pub mod snapshots;
pub mod ssh;
pub mod toolchains;
pub mod tweaks;
pub mod virustotal;

use serde::Serialize;

/// Texte à traduire par la page : la clé est le texte français (comme en Swift), `{{0}}`… sont
/// remplacés par `args`. Formes spéciales d'argument, mises en forme par la page dans sa langue :
///   « @date:<secondes Unix> » → « il y a 3 jours (4 nov. 2026) »
///   « @t:<clé> »              → clé traduite
///   « @tl:<clé>|<clé>… »      → clés traduites, séparées par des virgules
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Text {
    pub key: String,
    pub args: Vec<String>,
}

pub fn t(key: &str) -> Text {
    Text { key: key.into(), args: Vec::new() }
}

pub fn tf(key: &str, args: &[String]) -> Text {
    Text { key: key.into(), args: args.to_vec() }
}

/// Texte affiché tel quel (numéro de version, nom propre, sortie d'un outil).
pub fn raw(text: &str) -> Text {
    tf("{{0}}", &[text.to_string()])
}

/// Valeur d'une ligne « clé: valeur » (route, scutil…).
pub fn field<'a>(output: &'a str, key: &str) -> Option<&'a str> {
    output.lines().map(str::trim).find_map(|l| l.strip_prefix(key)?.strip_prefix(':').map(str::trim))
}
