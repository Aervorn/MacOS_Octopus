//! Réglages cachés de macOS (`defaults`) et actions de maintenance (portage de Tweaks.swift).
//! La page envoie un identifiant et une valeur : le domaine, la clé et le type viennent du
//! catalogue ci-dessous, et la valeur est vérifiée selon le type.

use crate::sys::{privileged, process};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Kind {
    /// Case à cocher. `inverted` : la case cochée écrit `false` (« Ne pas… »).
    Toggle { default: bool, inverted: bool },
    Choice { options: Vec<(String, String)>, default: String },
    Number { default: f64, min: f64, max: f64, step: f64, unit: String,
             /// Maximum du champ de saisie libre, au-delà de la plage du curseur.
             input_max: Option<f64> },
    Folder { default: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tweak {
    pub id: &'static str,
    /// Clé de traduction (texte français).
    pub title: &'static str,
    pub detail: Option<&'static str>,
    pub domain: &'static str,
    pub key: &'static str,
    pub kind: Kind,
    /// App relancée pour appliquer le réglage.
    pub relaunch: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: &'static str,
    pub title: &'static str,
    pub symbol: &'static str,
    pub tweaks: Vec<Tweak>,
}

fn toggle(default: bool) -> Kind { Kind::Toggle { default, inverted: false } }
fn inverted(default: bool) -> Kind { Kind::Toggle { default, inverted: true } }
fn seconds(default: f64) -> Kind { Kind::Number { default, min: 0.0, max: 2.0, step: 0.1, unit: "s".into(), input_max: None } }
/// Délai du Dock : saisie libre, car les apps qui le remplacent (DockDoor Pro) le règlent sur 1000 s.
fn dock_delay() -> Kind { Kind::Number { default: 0.5, min: 0.0, max: 2.0, step: 0.1, unit: "s".into(), input_max: Some(100_000.0) } }

fn tw(id: &'static str, title: &'static str, detail: Option<&'static str>, domain: &'static str, key: &'static str,
      kind: Kind, relaunch: Option<&'static str>) -> Tweak {
    Tweak { id, title, detail, domain, key, kind, relaunch }
}

pub fn catalog() -> Vec<Group> {
    const F: Option<&str> = Some("Finder");
    const D: Option<&str> = Some("Dock");
    const UI: Option<&str> = Some("SystemUIServer");
    let home = std::env::var("HOME").unwrap_or_default();
    vec![
        Group { id: "finder", title: "Finder", symbol: "folder", tweaks: vec![
            tw("hidden", "Afficher les fichiers cachés", Some("Raccourci dans le Finder : ⌘⇧."), "com.apple.finder", "AppleShowAllFiles", toggle(false), F),
            tw("extensions", "Afficher toutes les extensions de fichiers", None, "NSGlobalDomain", "AppleShowAllExtensions", toggle(false), F),
            tw("pathbar", "Afficher la barre du chemin", None, "com.apple.finder", "ShowPathbar", toggle(false), F),
            tw("statusbar", "Afficher la barre d'état", None, "com.apple.finder", "ShowStatusBar", toggle(false), F),
            tw("posixtitle", "Chemin complet dans le titre des fenêtres", None, "com.apple.finder", "_FXShowPosixPathInTitle", toggle(false), F),
            tw("foldersfirst", "Dossiers en premier dans les listes", None, "com.apple.finder", "_FXSortFoldersFirst", toggle(false), F),
            tw("extwarning", "Avertir quand on change une extension", None, "com.apple.finder", "FXEnableExtensionChangeWarning", toggle(true), F),
        ]},
        Group { id: "dsstore", title: "Fichiers .DS_Store", symbol: "doc.badge.gearshape", tweaks: vec![
            tw("dsnetwork", "Ne pas en créer sur les volumes réseau", Some("Évite d'encombrer les partages du NAS avec des fichiers .DS_Store."), "com.apple.desktopservices", "DSDontWriteNetworkStores", toggle(false), F),
            tw("dsusb", "Ne pas en créer sur les disques USB", None, "com.apple.desktopservices", "DSDontWriteUSBStores", toggle(false), F),
        ]},
        Group { id: "screenshots", title: "Captures d'écran", symbol: "camera.viewfinder", tweaks: vec![
            tw("shotformat", "Format", None, "com.apple.screencapture", "type", Kind::Choice {
                options: [("PNG", "png"), ("JPEG", "jpg"), ("HEIC", "heic"), ("PDF", "pdf"), ("TIFF", "tiff")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(),
                default: "png".into() }, UI),
            tw("shotlocation", "Dossier d'enregistrement", None, "com.apple.screencapture", "location", Kind::Folder { default: format!("{home}/Desktop") }, UI),
            tw("shotshadow", "Ombre autour des fenêtres capturées", None, "com.apple.screencapture", "disable-shadow", inverted(false), UI),
            tw("shotdate", "Date et heure dans le nom du fichier", None, "com.apple.screencapture", "include-date", toggle(true), UI),
        ]},
        Group { id: "dock", title: "Dock", symbol: "dock.rectangle", tweaks: vec![
            tw("dockdelay", "Délai avant l'apparition (masquage auto)", Some("0 : le Dock apparaît dès que la souris touche le bord."), "com.apple.dock", "autohide-delay", dock_delay(), D),
            tw("dockanim", "Durée de l'animation (masquage auto)", None, "com.apple.dock", "autohide-time-modifier", seconds(0.5), D),
            tw("dockrecents", "Afficher les apps récentes", None, "com.apple.dock", "show-recents", toggle(true), D),
            tw("dockstatic", "N'afficher que les apps ouvertes", None, "com.apple.dock", "static-only", toggle(false), D),
            tw("dockhidden", "Icônes translucides pour les apps masquées", None, "com.apple.dock", "showhidden", toggle(false), D),
        ]},
        Group { id: "misc", title: "Divers", symbol: "slider.horizontal.3", tweaks: vec![
            tw("savepanel", "Fenêtres d'enregistrement développées par défaut", None, "NSGlobalDomain", "NSNavPanelExpandedStateForSaveMode", toggle(false), None),
            tw("printpanel", "Fenêtres d'impression développées par défaut", None, "NSGlobalDomain", "PMPrintingExpandedStateForPrint", toggle(false), None),
            tw("textedit", "TextEdit : texte brut par défaut", None, "com.apple.TextEdit", "RichText", inverted(true), None),
            tw("presshold", "Maintenir une touche pour la répéter (au lieu des accents)", Some("Pris en compte par les apps relancées après le changement."), "NSGlobalDomain", "ApplePressAndHoldEnabled", inverted(true), None),
        ]},
    ]
}

/// Valeur telle que l'interface l'affiche (inversion déjà appliquée).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Value {
    Bool(bool),
    Number(f64),
    Text(String),
}

fn find(id: &str) -> Result<Tweak, String> {
    catalog().into_iter().flat_map(|g| g.tweaks).find(|t| t.id == id).ok_or_else(|| format!("Réglage inconnu : {id}"))
}

/// Valeur stockée → valeur affichée (défaut si la clé est absente).
pub fn shown(tweak: &Tweak, stored: Option<&plist::Value>) -> Value {
    match &tweak.kind {
        Kind::Toggle { default, inverted } => {
            let v = stored.and_then(|v| v.as_boolean().or_else(|| v.as_signed_integer().map(|n| n != 0))).unwrap_or(*default);
            Value::Bool(v != *inverted)
        }
        Kind::Number { default, .. } => Value::Number(stored.and_then(|v| v.as_real().or_else(|| v.as_signed_integer().map(|n| n as f64))).unwrap_or(*default)),
        Kind::Choice { default, .. } | Kind::Folder { default } => Value::Text(stored.and_then(|v| v.as_string()).unwrap_or(default).to_string()),
    }
}

/// Lit toutes les valeurs, un `defaults export` par domaine.
pub fn values() -> HashMap<String, Value> {
    let tweaks: Vec<Tweak> = catalog().into_iter().flat_map(|g| g.tweaks).collect();
    let mut domains: HashMap<&str, Option<plist::Dictionary>> = HashMap::new();
    for t in &tweaks {
        domains.entry(t.domain).or_insert_with(|| {
            let out = process::run("/usr/bin/defaults", &["export", t.domain, "-"], &[]).ok()?;
            plist::Value::from_reader_xml(out.stdout.as_bytes()).ok()?.into_dictionary()
        });
    }
    tweaks.iter().map(|t| {
        let stored = domains.get(t.domain).and_then(|d| d.as_ref()).and_then(|d| d.get(t.key));
        (t.id.to_string(), shown(t, stored))
    }).collect()
}

/// Arguments de `defaults write` pour une valeur, vérifiée selon le type du réglage.
pub fn write_arguments(tweak: &Tweak, value: &Value) -> Result<Vec<String>, String> {
    let typed = match (&tweak.kind, value) {
        (Kind::Toggle { inverted, .. }, Value::Bool(b)) => vec!["-bool".into(), (b != inverted).to_string()],
        (Kind::Number { min, max, input_max, .. }, Value::Number(n)) if n >= min && *n <= input_max.unwrap_or(*max) => vec!["-float".into(), n.to_string()],
        (Kind::Choice { options, .. }, Value::Text(s)) if options.iter().any(|(_, v)| v == s) => vec!["-string".into(), s.clone()],
        (Kind::Folder { .. }, Value::Text(s)) if s.starts_with('/') && std::path::Path::new(s).is_dir() => vec!["-string".into(), s.clone()],
        _ => return Err("Valeur invalide pour ce réglage.".into()),
    };
    Ok([vec!["write".into(), tweak.domain.into(), tweak.key.into()], typed].concat())
}

/// Écrit (ou, sans valeur, supprime la clé : macOS reprend son défaut), puis relance l'app.
/// Renvoie l'app relancée.
pub fn set(id: &str, value: Option<Value>) -> Result<Option<&'static str>, String> {
    let tweak = find(id)?;
    let args = match &value {
        Some(v) => write_arguments(&tweak, v)?,
        None => vec!["delete".into(), tweak.domain.into(), tweak.key.into()],
    };
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = process::run("/usr/bin/defaults", &refs, &[]).map_err(|e| e.to_string())?;
    // « delete » échoue si la clé n'existe pas déjà : ce n'est pas une erreur
    if !out.success && value.is_some() { return Err(out.combined.trim().to_string()); }
    if let Some(app) = tweak.relaunch {
        let _ = process::run("/usr/bin/killall", &[app], &[]);
    }
    Ok(tweak.relaunch)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Maintenance {
    pub id: &'static str,
    pub title: &'static str,
    pub detail: &'static str,
    pub symbol: &'static str,
    pub needs_admin: bool,
    #[serde(skip)]
    pub command: &'static str,
}

pub fn maintenance() -> Vec<Maintenance> {
    vec![
        Maintenance { id: "relaunchFinder", title: "Relancer le Finder", detail: "Quand le Finder ne se rafraîchit plus ou se fige.", symbol: "folder", needs_admin: false, command: "/usr/bin/killall Finder" },
        Maintenance { id: "relaunchDock", title: "Relancer le Dock", detail: "Quand le Dock ou Mission Control se comportent bizarrement.", symbol: "dock.rectangle", needs_admin: false, command: "/usr/bin/killall Dock" },
        Maintenance { id: "launchServices", title: "Reconstruire « Ouvrir avec »", detail: "Supprime les doublons et les apps disparues du menu « Ouvrir avec » et de « Choisir une app ».", symbol: "arrow.up.forward.app", needs_admin: false,
            command: "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -kill -r -domain local -domain system -domain user" },
        Maintenance { id: "spotlight", title: "Réindexer Spotlight", detail: "Efface puis reconstruit l'index du disque système. La recherche est incomplète pendant quelques dizaines de minutes.", symbol: "magnifyingglass", needs_admin: true, command: "/usr/bin/mdutil -E /" },
        Maintenance { id: "purgeMemory", title: "Libérer la mémoire inactive", detail: "Vide les caches disque en mémoire (purge). Rarement utile : macOS les réutilise de lui-même.", symbol: "memorychip", needs_admin: true, command: "/usr/sbin/purge" },
    ]
}

pub fn run_maintenance(id: &str) -> Result<(), String> {
    let action = maintenance().into_iter().find(|m| m.id == id).ok_or_else(|| format!("Action inconnue : {id}"))?;
    if action.needs_admin {
        privileged::run(action.command).map(|_| ())
    } else {
        let out = process::run("/bin/sh", &["-c", action.command], &[]).map_err(|e| e.to_string())?;
        if out.success { Ok(()) } else { Err(out.combined.trim().to_string()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_checked() {
        let shadow = find("shotshadow").unwrap();
        // « Ombre » cochée = disable-shadow false
        assert_eq!(write_arguments(&shadow, &Value::Bool(true)).unwrap(), ["write", "com.apple.screencapture", "disable-shadow", "-bool", "false"]);
        assert_eq!(shown(&shadow, Some(&plist::Value::Boolean(true))), Value::Bool(false));
        assert_eq!(shown(&shadow, None), Value::Bool(true));
        let delay = find("dockdelay").unwrap();
        assert!(write_arguments(&delay, &Value::Number(200_000.0)).is_err());
        assert!(write_arguments(&delay, &Value::Number(0.0)).is_ok());
        assert!(write_arguments(&delay, &Value::Number(1000.0)).is_ok());
        assert!(write_arguments(&delay, &Value::Number(-1.0)).is_err());
        assert!(write_arguments(&find("dockanim").unwrap(), &Value::Number(1000.0)).is_err());
        let format = find("shotformat").unwrap();
        assert!(write_arguments(&format, &Value::Text("gif; rm -rf".into())).is_err());
        assert!(write_arguments(&find("shotlocation").unwrap(), &Value::Text("relative".into())).is_err());
        assert!(find("nope").is_err());
        let ids: Vec<&str> = catalog().iter().flat_map(|g| g.tweaks.iter().map(|t| t.id)).collect();
        assert_eq!(ids.len(), 22);
    }
}
