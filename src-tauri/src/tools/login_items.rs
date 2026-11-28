//! Éléments « Ouvrir à l'ouverture de session » (Réglages Système > Général > Ouverture), lus et
//! retirés via System Events. Ce sont eux que `mo optimize` contrôle (« Login Items »), et non les
//! LaunchAgents de launch_items.rs. Au premier accès, macOS demande d'autoriser Octopus à contrôler
//! System Events (Confidentialité et sécurité > Automatisation).

use crate::sys::process;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginItem {
    /// Position dans la liste de System Events (à partir de 1). Plusieurs éléments peuvent
    /// porter le même nom : c'est la position qui les distingue, et elle sert à les retirer.
    pub index: usize,
    /// Nom affiché dans les Réglages.
    pub name: String,
    /// Chemin enregistré, s'il est lisible.
    pub path: Option<String>,
    /// Ouverte masquée.
    pub hidden: bool,
    /// App retrouvée : au chemin enregistré, ou ailleurs sous le même nom. `None` : introuvable.
    pub app_path: Option<String>,
}

/// Une ligne par élément : « nom ⇥ chemin ⇥ masqué » (même lecture que Mole).
const LIST_SCRIPT: &str = r#"set out to {}
set tabChar to ASCII character 9
tell application "System Events"
    repeat with li in login items
        set n to ""
        set p to ""
        set h to "false"
        try
            set n to name of li as text
        end try
        try
            set p to POSIX path of (path of li as alias)
        on error
            try
                set p to path of li as text
            end try
        end try
        try
            set h to (hidden of li) as text
        end try
        set end of out to n & tabChar & p & tabChar & h
    end repeat
end tell
set AppleScript's text item delimiters to linefeed
return out as text"#;

/// Les positions arrivent en arguments, de la plus grande à la plus petite : retirer un élément
/// ne décale pas ceux qui restent à retirer.
const DELETE_SCRIPT: &str = r#"on run argv
    tell application "System Events"
        repeat with n in argv
            delete login item (n as integer)
        end repeat
    end tell
end run"#;

/// Message (clé française, traduite par la page) quand macOS refuse l'accès à System Events.
pub const NOT_AUTHORIZED: &str = "Octopus n'a pas le droit de contrôler System Events. Autorise-le dans Réglages Système > Confidentialité et sécurité > Automatisation, puis actualise.";

/// Clé française, traduite par la page.
pub const CHANGED: &str = "La liste a changé depuis son affichage. Actualise puis réessaie.";

fn osascript_error(output: &str) -> String {
    // -1743 : errAEEventNotPermitted (accès refusé dans Automatisation)
    if output.contains("-1743") || output.contains("Not authorized") {
        NOT_AUTHORIZED.to_string()
    } else {
        output.trim().to_string()
    }
}

/// Une entrée par ligne, positions à partir de 1 (les lignes sans nom gardent leur place).
pub fn parse(output: &str) -> Vec<(usize, String, Option<String>, bool)> {
    output.lines().enumerate().filter_map(|(i, l)| {
        let mut f = l.split('\t');
        let name = f.next()?.trim().to_string();
        if name.is_empty() { return None; }
        let path = f.next().map(|p| p.trim().trim_end_matches('/').to_string()).filter(|p| p.starts_with('/'));
        let hidden = f.next().map(|h| h.trim() == "true").unwrap_or(false);
        Some((i + 1, name, path, hidden))
    }).collect()
}

/// Retrouve l'app : au chemin enregistré, sinon par son nom dans les dossiers d'apps puis Spotlight.
fn resolve(name: &str, path: Option<&str>) -> Option<String> {
    if let Some(p) = path {
        if Path::new(p).exists() { return Some(p.to_string()); }
    }
    // Nom du bundle : celui du chemin enregistré, sinon le nom affiché
    let bundle = path.and_then(|p| Path::new(p).file_name()).map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| if name.ends_with(".app") { name.to_string() } else { format!("{name}.app") });
    let home = std::env::var("HOME").unwrap_or_default();
    for dir in ["/Applications".to_string(), "/Applications/Utilities".to_string(), format!("{home}/Applications")] {
        let candidate = Path::new(&dir).join(&bundle);
        if candidate.exists() { return Some(candidate.to_string_lossy().into_owned()); }
    }
    // Spotlight, seulement pour des noms sans caractère spécial dans une requête
    let display = bundle.trim_end_matches(".app");
    if [&bundle[..], display].iter().any(|s| s.contains(['\'', '"', '\\', '*'])) { return None; }
    let query = format!("kMDItemContentType == 'com.apple.application-bundle' && (kMDItemFSName == '{bundle}' || kMDItemDisplayName == '{display}')");
    let out = process::run("/usr/bin/mdfind", &[&query], &[]).ok()?;
    out.stdout.lines().map(str::trim).find(|l| !l.is_empty() && !l.contains("/.Trash/")).map(str::to_string)
}

pub fn list() -> Result<Vec<LoginItem>, String> {
    let out = process::run("/usr/bin/osascript", &["-e", LIST_SCRIPT], &[]).map_err(|e| e.to_string())?;
    if !out.success { return Err(osascript_error(&out.combined)); }
    let mut items: Vec<LoginItem> = parse(&out.stdout).into_iter().map(|(index, name, path, hidden)| {
        let app_path = resolve(&name, path.as_deref());
        LoginItem { index, name, path, hidden, app_path }
    }).collect();
    // Doublons de nom : l'app trouvée d'abord, puis par position
    items.sort_by_key(|i| (i.name.to_lowercase(), i.app_path.is_none(), i.index));
    Ok(items)
}

/// Élément à retirer, tel que la page l'a reçu : la position, vérifiée avec le nom et le chemin.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Target {
    pub index: usize,
    pub name: String,
    pub path: Option<String>,
}

/// Retire des éléments de la liste (l'app elle-même n'est pas touchée).
pub fn remove(targets: &[Target]) -> Result<(), String> {
    // La liste a pu changer depuis son affichage : chaque position doit encore désigner le même élément
    let current = list()?;
    for t in targets {
        if !current.iter().any(|i| i.index == t.index && i.name == t.name && i.path == t.path) {
            return Err(CHANGED.to_string());
        }
    }
    let mut indexes: Vec<usize> = targets.iter().map(|t| t.index).collect();
    indexes.sort_unstable_by(|a, b| b.cmp(a));
    indexes.dedup();
    if indexes.is_empty() { return Ok(()); }
    let numbers: Vec<String> = indexes.iter().map(usize::to_string).collect();
    let mut args: Vec<&str> = vec!["-e", DELETE_SCRIPT];
    args.extend(numbers.iter().map(String::as_str));
    let out = process::run("/usr/bin/osascript", &args, &[]).map_err(|e| e.to_string())?;
    if out.success { Ok(()) } else { Err(osascript_error(&out.combined)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_is_parsed() {
        let items = parse("Thaw\t\tfalse\n\t/x\tfalse\nRaycast\t/Applications/Raycast.app/\ttrue\nThaw\t/Applications/Thaw.app/\tfalse\n");
        assert_eq!(items, vec![
            (1, "Thaw".to_string(), None, false),
            (3, "Raycast".to_string(), Some("/Applications/Raycast.app".to_string()), true),
            (4, "Thaw".to_string(), Some("/Applications/Thaw.app".to_string()), false),
        ]);
    }

    #[test]
    fn denied_access_is_explained() {
        assert_eq!(osascript_error("execution error: Not authorized to send Apple events to System Events. (-1743)"), NOT_AUTHORIZED);
        assert_eq!(osascript_error("  other  "), "other");
    }
}
