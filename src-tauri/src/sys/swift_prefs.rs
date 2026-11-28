//! Préférences de la version Swift d'Octopus, reprises au premier lancement de la version Tauri.
//! Même identifiant d'app : elles sont dans le domaine io.github.aervorn.octopus de `defaults`.

use super::process;
use serde::Serialize;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftPrefs {
    /// « clair », « noir », « systeme » (thèmes de la version Tauri).
    pub theme: Option<String>,
    /// « fr », « en ».
    pub language: Option<String>,
    /// Identifiants de la version Tauri : « formula:wget », « cask:mp3tag ».
    pub brew_excluded: Vec<String>,
    pub custom_extensions: Vec<String>,
}

const DOMAIN: &str = "io.github.aervorn.octopus";

/// « Formule:wget » / « App (cask):mp3tag » (identifiants Swift) → « formula:wget » / « cask:mp3tag ».
pub fn convert_brew_id(id: &str) -> Option<String> {
    let (kind, name) = id.split_once(':')?;
    let kind = match kind { "Formule" => "formula", "App (cask)" => "cask", _ => return None };
    (!name.is_empty()).then(|| format!("{kind}:{name}"))
}

pub fn parse(dict: &plist::Dictionary) -> SwiftPrefs {
    let strings = |key: &str| -> Vec<String> {
        dict.get(key).and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_string().map(str::to_string)).collect()).unwrap_or_default()
    };
    SwiftPrefs {
        theme: dict.get("appearance").and_then(|v| v.as_string()).and_then(|a| match a {
            "light" => Some("clair"), "dark" => Some("noir"), "system" => Some("systeme"), _ => None,
        }).map(str::to_string),
        language: strings("AppleLanguages").first().and_then(|l| {
            let code = l.split(['-', '_']).next().unwrap_or("");
            matches!(code, "fr" | "en").then(|| code.to_string())
        }),
        brew_excluded: strings("brewExcludedPackages").iter().filter_map(|i| convert_brew_id(i)).collect(),
        custom_extensions: strings("DefaultApps.customExtensions"),
    }
}

/// `None` si la version Swift n'a jamais été utilisée sur ce Mac.
pub fn read() -> Option<SwiftPrefs> {
    let out = process::run("/usr/bin/defaults", &["export", DOMAIN, "-"], &[]).ok()?;
    if !out.success { return None; }
    let value = plist::Value::from_reader_xml(out.stdout.as_bytes()).ok()?;
    Some(parse(value.as_dictionary()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn swift_prefs_are_converted() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
            <key>appearance</key><string>dark</string>
            <key>AppleLanguages</key><array><string>en</string></array>
            <key>brewExcludedPackages</key><array><string>App (cask):mp3tag</string><string>Formule:wget</string><string>bizarre</string></array>
            <key>DefaultApps.customExtensions</key><array><string>toml</string></array>
            <key>SUEnableAutomaticChecks</key><true/></dict></plist>"#;
        let v = plist::Value::from_reader_xml(xml.as_bytes()).unwrap();
        let p = parse(v.as_dictionary().unwrap());
        assert_eq!(p, SwiftPrefs { theme: Some("noir".into()), language: Some("en".into()),
            brew_excluded: vec!["cask:mp3tag".into(), "formula:wget".into()], custom_extensions: vec!["toml".into()] });
        assert_eq!(parse(&plist::Dictionary::new()), SwiftPrefs::default());
    }
}
