//! LaunchAgents et LaunchDaemons installés par des apps (portage de LaunchItemsStore.swift).
//! Ceux d'Apple, dans /System, ne sont pas listés.
//!
//! Les actions reçoivent des chemins de la page : chacun est vérifié (dans l'un des trois dossiers,
//! fichier .plist existant) et le label est relu dans le fichier lui-même.

use crate::sys::{privileged, process};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// ~/Library/LaunchAgents : pour toi seulement.
    User,
    /// /Library/LaunchAgents : pour chaque utilisateur, à l'ouverture de session.
    AllUsers,
    /// /Library/LaunchDaemons : pour tout le Mac, en root, dès le démarrage.
    System,
}

impl Scope {
    pub const ALL: [Scope; 3] = [Scope::User, Scope::AllUsers, Scope::System];

    pub fn directory(self) -> PathBuf {
        match self {
            Scope::User => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/LaunchAgents"),
            Scope::AllUsers => PathBuf::from("/Library/LaunchAgents"),
            Scope::System => PathBuf::from("/Library/LaunchDaemons"),
        }
    }

    /// Domaine launchctl : la session de l'utilisateur, ou le système.
    pub fn domain(self, uid: &str) -> String {
        if self == Scope::System { "system".into() } else { format!("gui/{uid}") }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum State {
    Running { pid: u32 },
    /// Chargé par launchd mais pas en cours (lancé à la demande, ou terminé).
    Loaded { last_exit: Option<i32> },
    NotLoaded,
    Disabled,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Signer {
    Apple,
    Developer { name: String, team: Option<String> },
    AdHoc,
    Unsigned,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchItem {
    pub path: String,
    pub label: String,
    pub scope: Scope,
    /// Exécutable lancé (Program, ou premier élément de ProgramArguments, ou BundleProgram).
    pub program: Option<String>,
    pub arguments: Vec<String>,
    /// `null` : chemin relatif à une app (BundleProgram), invérifiable.
    pub program_exists: Option<bool>,
    pub run_at_load: bool,
    pub keep_alive: bool,
    pub start_interval: Option<i64>,
    pub has_calendar_interval: bool,
    pub watches_paths: bool,
    pub associated_bundle_ids: Vec<String>,
    /// App propriétaire (déduite du chemin du programme), si on la trouve.
    pub owning_app: Option<String>,
    pub modified: Option<i64>,
    pub state: State,
    pub signer: Signer,
}

/// Lit un .plist de launchd.
pub fn read_item(path: &Path, scope: Scope) -> Option<LaunchItem> {
    let value = plist::Value::from_file(path).ok()?;
    let d = value.as_dictionary()?;
    let s = |k: &str| d.get(k).and_then(|v| v.as_string()).map(str::to_string);
    let b = |k: &str| d.get(k).and_then(|v| v.as_boolean()).unwrap_or(false);
    let label = s("Label").unwrap_or_else(|| path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let arguments: Vec<String> = d.get("ProgramArguments").and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_string().map(str::to_string)).collect()).unwrap_or_default();
    let program = s("Program").or_else(|| arguments.first().cloned());
    let bundle_program = s("BundleProgram");
    let program_exists = match &program {
        Some(p) if p.starts_with('/') => Some(Path::new(p).exists()),
        _ if bundle_program.is_some() => None,
        _ => None,
    };
    // KeepAlive peut être un booléen ou un dictionnaire de conditions
    let keep_alive = d.get("KeepAlive").map(|v| v.as_boolean().unwrap_or(v.as_dictionary().is_some())).unwrap_or(false);
    let associated = match d.get("AssociatedBundleIdentifiers") {
        Some(plist::Value::Array(a)) => a.iter().filter_map(|x| x.as_string().map(str::to_string)).collect(),
        Some(plist::Value::String(one)) => vec![one.clone()],
        _ => Vec::new(),
    };
    let program = program.or(bundle_program);
    let owning_app = program.as_deref().and_then(|p| p.find(".app/").map(|i| format!("{}.app", &p[..i])));
    let modified = std::fs::metadata(path).ok().and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64);
    Some(LaunchItem {
        path: path.to_string_lossy().into_owned(),
        label,
        scope,
        arguments: arguments.into_iter().skip(1).collect(),
        program,
        program_exists,
        run_at_load: b("RunAtLoad"),
        keep_alive,
        start_interval: d.get("StartInterval").and_then(|v| v.as_signed_integer()),
        has_calendar_interval: d.contains_key("StartCalendarInterval"),
        watches_paths: d.contains_key("WatchPaths") || d.contains_key("QueueDirectories"),
        associated_bundle_ids: associated,
        owning_app,
        modified,
        state: State::Unknown,
        signer: Signer::Unknown,
    })
}

/// `launchctl list` : « PID  Statut  Label », PID « - » si l'élément ne tourne pas.
pub fn parse_launchctl_list(output: &str) -> HashMap<String, (Option<u32>, Option<i32>)> {
    output.lines().skip(1).filter_map(|l| {
        let f: Vec<&str> = l.split('\t').collect();
        (f.len() >= 3).then(|| (f[2].to_string(), (f[0].parse().ok(), f[1].parse().ok())))
    }).collect()
}

/// `launchctl print-disabled` : « "label" => disabled » (ou « => true » sur les anciens macOS).
pub fn parse_disabled(output: &str) -> HashSet<String> {
    output.lines().filter_map(|l| {
        let (label, value) = l.split_once("=>")?;
        matches!(value.trim(), "disabled" | "true").then(|| label.trim().trim_matches('"').to_string())
    }).collect()
}

/// `launchctl print system/<label>` (lisible sans droits).
pub fn parse_system_print(output: &str, success: bool) -> State {
    if !success {
        return if output.contains("Could not find service") { State::NotLoaded } else { State::Unknown };
    }
    let mut pid = None;
    let mut last_exit = None;
    for l in output.lines().map(str::trim) {
        if let Some(p) = l.strip_prefix("pid = ") { pid = p.parse().ok(); }
        if let Some(c) = l.strip_prefix("last exit code = ") {
            last_exit = c.chars().take_while(|ch| ch.is_ascii_digit() || *ch == '-').collect::<String>().parse().ok();
        }
    }
    pid.map(|pid| State::Running { pid }).unwrap_or(State::Loaded { last_exit })
}

/// Signataire, d'après `codesign -dv --verbose=2` (sortie d'erreur).
pub fn parse_signer(output: &str) -> Signer {
    if output.contains("not signed at all") { return Signer::Unsigned; }
    let authorities: Vec<&str> = output.lines().filter_map(|l| l.strip_prefix("Authority=")).collect();
    if let Some(first) = authorities.first() {
        if *first == "Software Signing" || first.starts_with("Apple ") { return Signer::Apple; }
        let mut name = first.to_string();
        for prefix in ["Developer ID Application: ", "Apple Development: ", "Mac Developer: "] {
            if let Some(rest) = name.strip_prefix(prefix) { name = rest.to_string(); }
        }
        let team = output.lines().find_map(|l| l.strip_prefix("TeamIdentifier=")).map(str::to_string);
        return Signer::Developer { name, team };
    }
    if output.contains("Signature=adhoc") { Signer::AdHoc } else { Signer::Unknown }
}

pub fn uid() -> String {
    process::run("/usr/bin/id", &["-u"], &[]).map(|o| o.stdout.trim().to_string()).unwrap_or_else(|_| "501".into())
}

pub fn list() -> Vec<LaunchItem> {
    let uid = uid();
    let mut items: Vec<LaunchItem> = Scope::ALL.iter().flat_map(|scope| {
        let dir = scope.directory();
        std::fs::read_dir(&dir).into_iter().flatten().flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("plist"))
            .filter_map(|p| read_item(&p, *scope))
            .collect::<Vec<_>>()
    }).collect();

    let out = |args: &[&str]| process::run("/bin/launchctl", args, &[]).map(|o| (o.combined, o.success)).unwrap_or_default();
    let user_list = parse_launchctl_list(&out(&["list"]).0);
    let user_disabled = parse_disabled(&out(&["print-disabled", &format!("gui/{uid}")]).0);
    let system_disabled = parse_disabled(&out(&["print-disabled", "system"]).0);
    for item in &mut items {
        item.state = match item.scope {
            Scope::System if system_disabled.contains(&item.label) => State::Disabled,
            Scope::System => { let (o, ok) = out(&["print", &format!("system/{}", item.label)]); parse_system_print(&o, ok) }
            _ if user_disabled.contains(&item.label) => State::Disabled,
            _ => match user_list.get(&item.label) {
                Some((Some(pid), _)) => State::Running { pid: *pid },
                Some((None, status)) => State::Loaded { last_exit: *status },
                None => State::NotLoaded,
            },
        };
    }

    // Signataires en parallèle (codesign est lent), un par programme distinct
    let programs: HashSet<String> = items.iter().filter(|i| i.program_exists == Some(true)).filter_map(|i| i.program.clone()).collect();
    let handles: Vec<_> = programs.into_iter().map(|p| std::thread::spawn(move || {
        let out = process::run("/usr/bin/codesign", &["-dv", "--verbose=2", &p], &[]).map(|o| o.combined).unwrap_or_default();
        (p, parse_signer(&out))
    })).collect();
    let signers: HashMap<String, Signer> = handles.into_iter().filter_map(|h| h.join().ok()).collect();
    for item in &mut items {
        if let Some(s) = item.program.as_ref().and_then(|p| signers.get(p)) { item.signer = s.clone(); }
    }
    items.sort_by_key(|i| i.label.to_lowercase());
    items
}

/// Vérifie qu'un chemin venu de la page est bien un élément de démarrage, et le relit.
pub fn validate(path: &str) -> Result<LaunchItem, String> {
    let p = Path::new(path);
    let scope = Scope::ALL.into_iter().find(|s| p.parent() == Some(s.directory().as_path()))
        .ok_or_else(|| format!("{path} n'est pas un élément de démarrage."))?;
    if p.extension().and_then(|e| e.to_str()) != Some("plist") || !p.is_file() {
        return Err(format!("{path} n'est pas un élément de démarrage."));
    }
    read_item(p, scope).ok_or_else(|| format!("{path} est illisible."))
}

#[derive(Clone, Copy, PartialEq)]
pub enum Action { Disable, Enable }

/// Désactive ou réactive : sans droits pour la session, une seule autorisation pour le système.
pub fn set_enabled(paths: &[String], action: Action) -> Result<(), String> {
    let uid = uid();
    let items: Vec<LaunchItem> = paths.iter().map(|p| validate(p)).collect::<Result<_, _>>()?;
    let commands = |item: &LaunchItem| {
        let domain = item.scope.domain(&uid);
        let path = process::shell_quote(&item.path);
        let target = process::shell_quote(&format!("{domain}/{}", item.label));
        match action {
            Action::Disable => vec![format!("/bin/launchctl bootout {domain} {path} 2>/dev/null"), format!("/bin/launchctl disable {target}")],
            Action::Enable => vec![format!("/bin/launchctl enable {target}"), format!("/bin/launchctl bootstrap {domain} {path} 2>/dev/null")],
        }
    };
    let session: Vec<String> = items.iter().filter(|i| i.scope != Scope::System).flat_map(commands).collect();
    let system: Vec<String> = items.iter().filter(|i| i.scope == Scope::System).flat_map(commands).collect();
    if !session.is_empty() {
        let out = process::run("/bin/sh", &["-c", &(session.join("; ") + "; true")], &[]).map_err(|e| e.to_string())?;
        if !out.success { return Err(out.combined.trim().to_string()); }
    }
    if !system.is_empty() {
        privileged::run(&(system.join("; ") + "; true"))?;
    }
    Ok(())
}

/// Arrête les éléments et met leurs fichiers à la Corbeille (récupérables). Renvoie les échecs.
pub fn move_to_trash(paths: &[String]) -> Result<Vec<String>, String> {
    let uid = uid();
    let items: Vec<LaunchItem> = paths.iter().map(|p| validate(p)).collect::<Result<_, _>>()?;
    let mut failures = Vec::new();
    for item in items.iter().filter(|i| i.scope == Scope::User) {
        let _ = process::run("/bin/launchctl", &["bootout", &item.scope.domain(&uid), &item.path], &[]);
        if crate::disk::trash::move_to_trash(Path::new(&item.path)).is_err() {
            failures.push(item.path.clone());
        }
    }
    let others: Vec<&LaunchItem> = items.iter().filter(|i| i.scope != Scope::User).collect();
    if !others.is_empty() {
        let trash = PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".Trash");
        let commands: Vec<String> = others.iter().flat_map(|i| {
            let name = Path::new(&i.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            vec![
                format!("/bin/launchctl bootout {} {} 2>/dev/null", i.scope.domain(&uid), process::shell_quote(&i.path)),
                format!("/bin/mv {} {}", process::shell_quote(&i.path), process::shell_quote(&trash.join(name).to_string_lossy())),
            ]
        }).collect();
        if privileged::run(&(commands.join("; ") + "; true")).is_err() {
            failures.extend(others.iter().map(|i| i.path.clone()));
        }
    }
    Ok(failures)
}

/// Contenu du .plist en XML lisible.
pub fn plist_text(path: &str) -> Result<String, String> {
    let item = validate(path)?;
    let out = process::run("/usr/bin/plutil", &["-convert", "xml1", "-o", "-", &item.path], &[]).map_err(|e| e.to_string())?;
    if out.success { Ok(out.stdout) } else { std::fs::read_to_string(&item.path).map_err(|e| e.to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parsers() {
        let list = parse_launchctl_list("PID\tStatus\tLabel\n512\t0\tcom.foo.agent\n-\t78\tcom.bar.helper\n");
        assert_eq!(list.get("com.foo.agent"), Some(&(Some(512), Some(0))));
        assert_eq!(list.get("com.bar.helper"), Some(&(None, Some(78))));
        let disabled = parse_disabled("disabled services = {\n\t\"com.foo.agent\" => disabled\n\t\"com.ok\" => enabled\n\t\"com.old\" => true\n}");
        assert!(disabled.contains("com.foo.agent") && disabled.contains("com.old") && !disabled.contains("com.ok"));
        assert_eq!(parse_system_print("\tpid = 321\n", true), State::Running { pid: 321 });
        assert_eq!(parse_system_print("\tlast exit code = 78: EX_CONFIG\n", true), State::Loaded { last_exit: Some(78) });
        assert_eq!(parse_system_print("Could not find service \"x\" in domain", false), State::NotLoaded);
        assert_eq!(parse_signer("Authority=Developer ID Application: Foo (AB12)\nTeamIdentifier=AB12"), Signer::Developer { name: "Foo (AB12)".into(), team: Some("AB12".into()) });
        assert_eq!(parse_signer("code object is not signed at all"), Signer::Unsigned);
    }

    #[test]
    fn plist_is_read() {
        let dir = std::env::temp_dir().join(format!("octopus-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("com.example.agent.plist");
        std::fs::write(&path, r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>Label</key><string>com.example.agent</string>
<key>ProgramArguments</key><array><string>/Applications/Example.app/Contents/MacOS/helper</string><string>--daemon</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>StartInterval</key><integer>3600</integer></dict></plist>"#).unwrap();
        let item = read_item(&path, Scope::User).unwrap();
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(item.label, "com.example.agent");
        assert_eq!(item.arguments, vec!["--daemon"]);
        assert!(item.keep_alive && item.run_at_load);
        assert_eq!(item.start_interval, Some(3600));
        assert_eq!(item.owning_app.as_deref(), Some("/Applications/Example.app"));
        assert_eq!(item.program_exists, Some(false), "programme introuvable : orphelin");
    }

    #[test]
    fn foreign_paths_are_refused() {
        assert!(validate("/etc/hosts").is_err());
        assert!(validate("/Library/LaunchDaemons/../../etc/passwd.plist").is_err());
    }
}
