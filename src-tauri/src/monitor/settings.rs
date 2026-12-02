//! Réglages de la surveillance et état mémorisé entre deux lancements (monitor.json).
//!
//! Rangés côté Rust, et non dans le stockage de la page : Octopus peut démarrer à l'ouverture de
//! session, fenêtre fermée, et doit savoir quoi surveiller sans attendre l'interface.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// Les vérifications, dans l'ordre de l'interface, avec leur fréquence par défaut (en heures).
pub const CHECKS: [(&str, u32); 7] = [
    ("homebrew", 6),
    ("mole", 24),
    ("disk", 1),
    ("security", 24),
    ("cleanup", 168),
    ("launchItems", 1),
    ("macos", 24),
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckSetting {
    pub enabled: bool,
    pub every_hours: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Interrupteur général : aucune vérification ne tourne sans lui.
    pub monitoring: bool,
    /// Fermer la fenêtre garde Octopus dans la barre des menus (et le retire du Dock).
    pub menu_bar: bool,
    /// Pas de notification la nuit : elles attendent la fin de la plage.
    pub quiet_hours: bool,
    pub quiet_start: u8,
    pub quiet_end: u8,
    pub checks: BTreeMap<String, CheckSetting>,
    /// Alerte quand l'espace libre passe sous ce seuil (Go).
    pub disk_threshold_gb: u32,
    /// Alerte quand un nettoyage libérerait au moins cela (Go).
    pub cleanup_threshold_gb: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            monitoring: false,
            menu_bar: false,
            quiet_hours: true,
            quiet_start: 22,
            quiet_end: 8,
            checks: default_checks(),
            disk_threshold_gb: 20,
            cleanup_threshold_gb: 5,
        }
    }
}

fn default_checks() -> BTreeMap<String, CheckSetting> {
    CHECKS
        .iter()
        .map(|(id, hours)| ((*id).to_string(), CheckSetting { enabled: true, every_hours: *hours }))
        .collect()
}

impl Settings {
    /// Complète ou corrige un fichier ancien ou modifié à la main.
    fn normalized(mut self) -> Self {
        for (id, setting) in default_checks() {
            self.checks.entry(id).or_insert(setting);
        }
        self.checks.retain(|id, _| CHECKS.iter().any(|(known, _)| known == id));
        for check in self.checks.values_mut() {
            check.every_hours = check.every_hours.clamp(1, 24 * 30);
        }
        self.quiet_start %= 24;
        self.quiet_end %= 24;
        self.disk_threshold_gb = self.disk_threshold_gb.clamp(1, 10_000);
        self.cleanup_threshold_gb = self.cleanup_threshold_gb.clamp(1, 10_000);
        self
    }

    pub fn check(&self, id: &str) -> Option<&CheckSetting> {
        self.checks.get(id).filter(|c| self.monitoring && c.enabled)
    }
}

/// Ce qu'une vérification a trouvé : de quoi écrire la notification et le menu dans les deux langues.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub check: String,
    /// Outil d'Octopus à ouvrir (identifiant de la barre latérale).
    pub target: String,
    pub count: usize,
    /// Noms (paquets, éléments, mises à jour…), pour le texte de la notification.
    pub items: Vec<String>,
    /// Taille concernée (espace libre, espace récupérable), en octets.
    pub bytes: Option<u64>,
    /// Change quand il y a du nouveau : on ne prévient qu'une fois par empreinte.
    pub fingerprint: String,
    /// Détail de chaque élément pour le menu de la barre des menus, dans l'ordre de `items`
    /// (« 1.2 → 1.3 » pour Homebrew). Vide pour les autres vérifications.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub details: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Runtime {
    /// Dernier passage de chaque vérification (secondes Unix).
    pub last_run: BTreeMap<String, u64>,
    pub findings: BTreeMap<String, Finding>,
    /// Empreinte déjà notifiée pour chaque vérification.
    pub notified: BTreeMap<String, String>,
    /// Éléments de démarrage connus ; `None` avant le premier relevé.
    pub launch_baseline: Option<BTreeSet<String>>,
    /// Paquets Homebrew exclus des mises à jour (réglage de la page, recopié ici).
    pub brew_excluded: Vec<String>,
    /// Langue de l'interface (« fr » ou « en »).
    pub language: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Stored {
    pub settings: Settings,
    pub runtime: Runtime,
}

pub fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("monitor.json")
}

pub fn load(data_dir: &Path) -> Stored {
    let stored: Stored = std::fs::read(path(data_dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    Stored { settings: stored.settings.normalized(), ..stored }
}

pub fn save(data_dir: &Path, stored: &Stored) {
    let _ = std::fs::create_dir_all(data_dir);
    let target = path(data_dir);
    let temp = target.with_extension("json.tmp");
    if let Ok(bytes) = serde_json::to_vec_pretty(stored) {
        if std::fs::write(&temp, bytes).is_ok() {
            let _ = std::fs::rename(&temp, &target);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_checks_are_added_and_unknown_removed() {
        let mut settings = Settings::default();
        settings.checks.remove("disk");
        settings.checks.insert("ancien".into(), CheckSetting { enabled: true, every_hours: 0 });
        let settings = settings.normalized();
        assert!(settings.checks.contains_key("disk"));
        assert!(!settings.checks.contains_key("ancien"));
    }

    #[test]
    fn nothing_runs_without_the_main_switch() {
        let settings = Settings::default();
        assert!(settings.check("homebrew").is_none());
        let settings = Settings { monitoring: true, ..settings };
        assert!(settings.check("homebrew").is_some());
    }
}
