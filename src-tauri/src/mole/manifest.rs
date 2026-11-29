//! Catalogue des commandes de Mole, lu depuis src-tauri/mole-commands.json (embarqué à la compilation).
//!
//! Les textes y sont en français et servent de clés de traduction côté page.

use serde::{Deserialize, Serialize};

/// Fichier partagé avec l'app Swift pendant la migration : une seule source.
const BUNDLED: &str = include_str!("../../mole-commands.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandManifest {
    pub schema_version: u32,
    pub tested_mole_versions: Vec<String>,
    pub categories: Vec<Category>,
    pub commands: Vec<Command>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub title: String,
    /// Nom de symbole SF Symbols de l'app Swift ; la page le traduit en icône.
    pub symbol: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: String,
    pub category: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub symbol: String,
    pub argv: Vec<String>,
    pub mode: Mode,
    pub native_view: Option<String>,
    pub destructive: Option<bool>,
    pub requires_apple_silicon: Option<bool>,
    /// Absente de la barre latérale, lancée d'ailleurs (« Désinstaller Mole » : lien des Réglages).
    pub hidden: Option<bool>,
    pub positional: Option<Positional>,
    pub options: Option<Vec<CommandOption>>,
    pub actions: Option<Vec<Action>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Terminal,
    Update,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OptionType {
    Toggle,
    Path,
    Number,
    Text,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Positional {
    #[serde(rename = "type")]
    pub kind: OptionType,
    pub label: String,
    pub multiple: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandOption {
    pub flag: String,
    #[serde(rename = "type")]
    pub kind: OptionType,
    pub label: String,
    /// Booléen, nombre ou texte selon le type : transmis tel quel à la page.
    pub default: Option<serde_json::Value>,
    pub danger: Option<bool>,
    pub excludes: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub id: String,
    pub title: String,
    pub argv: Vec<String>,
}

pub fn bundled() -> serde_json::Result<CommandManifest> {
    parse(BUNDLED)
}

pub fn parse(json: &str) -> serde_json::Result<CommandManifest> {
    serde_json::from_str(json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_manifest_parses() {
        let manifest = bundled().expect("mole-commands.json illisible");
        assert_eq!(manifest.schema_version, 1);
        assert!(!manifest.categories.is_empty());
        // Chaque commande appartient à une catégorie déclarée
        for command in &manifest.commands {
            assert!(
                manifest.categories.iter().any(|c| c.id == command.category),
                "catégorie inconnue pour {}",
                command.id
            );
        }
    }

    #[test]
    fn mole_removal_is_only_in_settings() {
        let manifest = bundled().unwrap();
        let remove = manifest.commands.iter().find(|c| c.id == "remove").expect("commande remove");
        assert_eq!(remove.hidden, Some(true));
    }

    #[test]
    fn destructive_commands_default_to_dry_run() {
        let manifest = bundled().unwrap();
        for command in manifest.commands.iter().filter(|c| c.destructive == Some(true)) {
            let dry_run = command
                .options
                .iter()
                .flatten()
                .find(|o| o.flag == "--dry-run")
                .unwrap_or_else(|| panic!("{} : pas de --dry-run", command.id));
            assert_eq!(dry_run.default, Some(serde_json::Value::Bool(true)), "{}", command.id);
        }
    }
}
