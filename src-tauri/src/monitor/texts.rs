//! Textes des notifications et du menu de la barre des menus, en français et en anglais.
//! (Écrits côté Rust : ils partent même quand l'interface n'est pas chargée.)

use super::settings::Finding;

pub fn french(language: &str) -> bool {
    !language.starts_with("en")
}

/// Taille lisible, en unités décimales comme le Finder (« 12,3 Go » / « 12.3 GB »).
pub fn size(bytes: u64, fr: bool) -> String {
    let gb = bytes as f64 / 1e9;
    let text = if gb >= 100.0 { format!("{gb:.0}") } else { format!("{gb:.1}") };
    if fr {
        format!("{} Go", text.replace('.', ","))
    } else {
        format!("{text} GB")
    }
}

/// Quelques noms, puis « … » au-delà de trois.
fn names(items: &[String]) -> String {
    let mut text = items.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    if items.len() > 3 {
        text.push('…');
    }
    text
}

fn plural(count: usize, one: &str, many: &str) -> String {
    if count > 1 {
        format!("{count} {many}")
    } else {
        format!("{count} {one}")
    }
}

/// Titre et texte de la notification.
pub fn notification(finding: &Finding, language: &str) -> (String, String) {
    let fr = french(language);
    let n = finding.count;
    let bytes = finding.bytes.unwrap_or(0);
    match (finding.check.as_str(), fr) {
        ("homebrew", true) => (
            if n > 1 { format!("{n} mises à jour Homebrew") } else { "Une mise à jour Homebrew".into() },
            names(&finding.items),
        ),
        ("homebrew", false) => (
            if n > 1 { format!("{n} Homebrew updates") } else { "A Homebrew update".into() },
            names(&finding.items),
        ),
        ("mole", true) => ("Nouvelle version de Mole".into(), format!("Mole {} est disponible.", names(&finding.items))),
        ("mole", false) => ("New Mole version".into(), format!("Mole {} is available.", names(&finding.items))),
        ("disk", true) => ("Disque presque plein".into(), format!("Il ne reste que {} de libre.", size(bytes, true))),
        ("disk", false) => ("Disk almost full".into(), format!("Only {} left.", size(bytes, false))),
        ("security", true) => (
            "Sécurité à vérifier".into(),
            format!("{} à revoir dans Vérifications.", plural(n, "point", "points")),
        ),
        ("security", false) => (
            "Security needs a look".into(),
            format!("{} to review in Checks.", plural(n, "item", "items")),
        ),
        ("cleanup", true) => ("Nettoyage conseillé".into(), format!("Mole pourrait libérer {}.", size(bytes, true))),
        ("cleanup", false) => ("Cleanup suggested".into(), format!("Mole could free {}.", size(bytes, false))),
        ("launchItems", true) => (
            if n > 1 { format!("{n} nouveaux éléments de démarrage") } else { "Nouvel élément de démarrage".into() },
            names(&finding.items),
        ),
        ("launchItems", false) => (
            if n > 1 { format!("{n} new startup items") } else { "New startup item".into() },
            names(&finding.items),
        ),
        ("macos", true) => (
            if n > 1 { format!("{n} mises à jour de macOS") } else { "Mise à jour de macOS".into() },
            names(&finding.items),
        ),
        ("macos", false) => (
            if n > 1 { format!("{n} macOS updates") } else { "macOS update".into() },
            names(&finding.items),
        ),
        (_, _) => ("Octopus".into(), names(&finding.items)),
    }
}

/// Ligne du menu de la barre des menus.
pub fn menu_line(finding: &Finding, language: &str) -> String {
    let fr = french(language);
    let n = finding.count;
    let bytes = finding.bytes.unwrap_or(0);
    match (finding.check.as_str(), fr) {
        ("homebrew", true) => format!("Homebrew : {}", plural(n, "mise à jour", "mises à jour")),
        ("homebrew", false) => format!("Homebrew: {}", plural(n, "update", "updates")),
        ("mole", true) => format!("Mole {} disponible", names(&finding.items)),
        ("mole", false) => format!("Mole {} available", names(&finding.items)),
        ("disk", true) => format!("Disque : {} libres", size(bytes, true)),
        ("disk", false) => format!("Disk: {} free", size(bytes, false)),
        ("security", true) => format!("Sécurité : {} à revoir", plural(n, "point", "points")),
        ("security", false) => format!("Security: {} to review", plural(n, "item", "items")),
        ("cleanup", true) => format!("Nettoyage : {} récupérables", size(bytes, true)),
        ("cleanup", false) => format!("Cleanup: {} to free", size(bytes, false)),
        ("launchItems", true) => format!("Démarrage : {}", plural(n, "nouvel élément", "nouveaux éléments")),
        ("launchItems", false) => format!("Startup: {}", plural(n, "new item", "new items")),
        ("macos", true) => format!("macOS : {}", plural(n, "mise à jour", "mises à jour")),
        ("macos", false) => format!("macOS: {}", plural(n, "update", "updates")),
        (_, _) => finding.check.clone(),
    }
}

/// En-tête du menu du clic gauche : « 7 mises à jour Homebrew ».
pub fn brew_header(count: usize, language: &str) -> String {
    if french(language) {
        format!("{} Homebrew", plural(count, "mise à jour", "mises à jour"))
    } else {
        format!("{} Homebrew {}", count, if count > 1 { "updates" } else { "update" })
    }
}

/// Ligne d'un paquet : « wget  1.24 → 1.25 ».
pub fn brew_line(name: &str, detail: Option<&String>) -> String {
    match detail {
        Some(d) => format!("{name}   {d}"),
        None => name.to_string(),
    }
}

/// « … et 3 autres ».
pub fn brew_more(count: usize, language: &str) -> String {
    if french(language) {
        format!("… et {} {}", count, if count > 1 { "autres" } else { "autre" })
    } else {
        format!("… and {count} more")
    }
}

pub struct TrayLabels {
    pub brew_none: &'static str,
    pub brew_off: &'static str,
    pub brew_open: &'static str,
    pub all_good: &'static str,
    pub checking: &'static str,
    pub check_now: &'static str,
    pub open: &'static str,
    pub quit: &'static str,
    pub test_title: &'static str,
    pub test_body: &'static str,
}

pub fn tray(language: &str) -> TrayLabels {
    if french(language) {
        TrayLabels {
            brew_none: "Homebrew : tout est à jour",
            brew_off: "Surveillance de Homebrew désactivée (Réglages)",
            brew_open: "Ouvrir Homebrew dans Octopus",
            all_good: "Rien à signaler",
            checking: "Vérification en cours…",
            check_now: "Vérifier maintenant",
            open: "Ouvrir Octopus",
            quit: "Quitter Octopus",
            test_title: "Octopus",
            test_body: "Les notifications d'Octopus fonctionnent.",
        }
    } else {
        TrayLabels {
            brew_none: "Homebrew: everything is up to date",
            brew_off: "Homebrew monitoring is off (Settings)",
            brew_open: "Open Homebrew in Octopus",
            all_good: "Nothing to report",
            checking: "Checking…",
            check_now: "Check Now",
            open: "Open Octopus",
            quit: "Quit Octopus",
            test_title: "Octopus",
            test_body: "Octopus notifications are working.",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_follow_the_language() {
        assert_eq!(size(12_340_000_000, true), "12,3 Go");
        assert_eq!(size(12_340_000_000, false), "12.3 GB");
        assert_eq!(size(250_000_000_000, true), "250 Go");
    }
}
