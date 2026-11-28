//! Inspecteur d'app (portage de AppInspector.swift) : identité, signature, Gatekeeper,
//! quarantaine, droits (entitlements), usages de la vie privée, composants embarqués.
//!
//! Rust renvoie les faits ; le verdict et les libellés sont calculés par la page.

use crate::sys::{privileged, process};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Signature {
    Apple,
    AppStore,
    DeveloperId { name: String },
    Development { name: String },
    AdHoc,
    SelfSigned { name: String },
    Unsigned,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Gatekeeper {
    Notarized,
    DeveloperId,
    AppStore,
    Apple,
    Rejected { reason: Option<String> },
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quarantine {
    /// App qui a téléchargé le fichier (Safari, Chrome…).
    agent: Option<String>,
    /// Secondes Unix.
    date: Option<i64>,
    raw: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Pair {
    key: String,
    value: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppReport {
    path: String,
    name: String,
    bundle_id: Option<String>,
    version: Option<String>,
    minimum_system: Option<String>,
    architectures: Vec<String>,
    size_bytes: Option<u64>,
    signature: Option<Signature>,
    signature_valid: Option<bool>,
    signature_error: Option<String>,
    authorities: Vec<String>,
    team_id: Option<String>,
    hardened_runtime: bool,
    signed_at: Option<String>,
    gatekeeper: Option<Gatekeeper>,
    quarantine: Option<Quarantine>,
    /// Valeurs : « true » / « false » pour les booléens, liste séparée par des virgules sinon.
    entitlements: Vec<Pair>,
    privacy_usages: Vec<Pair>,
    login_items: Vec<String>,
    launch_services: Vec<String>,
    system_extensions: Vec<String>,
    framework_count: usize,
    uses_sparkle: bool,
    is_from_app_store: bool,
}

/// Sortie de `codesign -dv --verbose=4` (sur la sortie d'erreur).
pub fn parse_signature(output: &str) -> (Signature, Vec<String>, Option<String>, bool, Option<String>, Vec<String>) {
    if output.contains("not signed at all") {
        return (Signature::Unsigned, Vec::new(), None, false, None, Vec::new());
    }
    let (mut authorities, mut team, mut runtime, mut signed_at, mut archs) = (Vec::new(), None, false, None, Vec::new());
    for l in output.lines() {
        if let Some(a) = l.strip_prefix("Authority=") { authorities.push(a.to_string()); }
        if let Some(t) = l.strip_prefix("TeamIdentifier=") { if t != "not set" { team = Some(t.to_string()); } }
        if let Some(t) = l.strip_prefix("Timestamp=") { signed_at = Some(t.to_string()); }
        if l.starts_with("CodeDirectory") && l.contains("runtime") { runtime = true; }
        if l.starts_with("Format=") {
            if let (Some(open), Some(close)) = (l.rfind('('), l.rfind(')')) {
                if open < close { archs = l[open + 1..close].split(' ').map(str::to_string).collect(); }
            }
        }
    }
    let signature = match authorities.first() {
        None => if output.contains("Signature=adhoc") { Signature::AdHoc } else { Signature::Unknown },
        Some(leaf) => {
            let root = authorities.last().cloned().unwrap_or_default();
            if leaf == "Software Signing" {
                Signature::Apple
            } else if leaf.starts_with("Apple Mac OS Application Signing") {
                Signature::AppStore
            } else if let Some(name) = leaf.strip_prefix("Developer ID Application: ") {
                Signature::DeveloperId { name: name.into() }
            } else if leaf.starts_with("Apple Development: ") || leaf.starts_with("Mac Developer: ") {
                Signature::Development { name: leaf.splitn(2, ": ").nth(1).unwrap_or("").into() }
            } else if root != "Apple Root CA" {
                // Chaîne qui ne remonte pas à Apple : certificat créé soi-même
                Signature::SelfSigned { name: leaf.clone() }
            } else {
                Signature::DeveloperId { name: leaf.clone() }
            }
        }
    };
    (signature, authorities, team, runtime, signed_at, archs)
}

/// `spctl --assess -vv` : « accepted » / « rejected », puis « source=Notarized Developer ID ».
pub fn parse_gatekeeper(output: &str, success: bool) -> Gatekeeper {
    let source = output.lines().find_map(|l| l.strip_prefix("source=")).unwrap_or("").to_string();
    if output.contains(": accepted") || (success && !source.is_empty()) {
        return match source.as_str() {
            "Notarized Developer ID" => Gatekeeper::Notarized,
            "Developer ID" => Gatekeeper::DeveloperId,
            "Mac App Store" => Gatekeeper::AppStore,
            "Apple" | "Apple System" => Gatekeeper::Apple,
            s if s.contains("Notarized") => Gatekeeper::Notarized,
            _ => Gatekeeper::DeveloperId,
        };
    }
    if output.contains("rejected") {
        return Gatekeeper::Rejected { reason: (!source.is_empty()).then_some(source) };
    }
    Gatekeeper::Unknown
}

/// Droits de `codesign -d --entitlements - --xml` (XML précédé d'éventuels messages).
pub fn parse_entitlements(output: &str) -> Vec<Pair> {
    let Some(start) = output.find("<?xml").or_else(|| output.find("<plist")) else { return Vec::new() };
    let Ok(value) = plist::Value::from_reader_xml(output[start..].as_bytes()) else { return Vec::new() };
    let Some(dict) = value.as_dictionary() else { return Vec::new() };
    let mut pairs: Vec<Pair> = dict.iter().map(|(k, v)| Pair { key: k.clone(), value: plist_text(v) }).collect();
    pairs.sort_by(|a, b| a.key.cmp(&b.key));
    pairs
}

fn plist_text(v: &plist::Value) -> String {
    match v {
        plist::Value::Boolean(b) => b.to_string(),
        plist::Value::String(s) => s.clone(),
        plist::Value::Array(a) => a.iter().map(plist_text).collect::<Vec<_>>().join(", "),
        plist::Value::Integer(i) => i.to_string(),
        other => format!("{other:?}"),
    }
}

/// « 0083;6720a1b2;Safari;UUID » : drapeaux, date (hexadécimal), app, identifiant.
pub fn parse_quarantine(raw: &str) -> Quarantine {
    let parts: Vec<&str> = raw.split(';').collect();
    Quarantine {
        date: parts.get(1).and_then(|h| i64::from_str_radix(h, 16).ok()),
        agent: parts.get(2).filter(|a| !a.is_empty()).map(|a| a.to_string()),
        raw: raw.into(),
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut list: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .collect();
    list.sort();
    list
}

/// Refuse tout ce qui n'est pas un paquet .app existant.
pub fn validate_app(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if !p.is_absolute() || p.extension().and_then(|e| e.to_str()) != Some("app") || !p.join("Contents").is_dir() {
        return Err(format!("{path} n'est pas une app."));
    }
    Ok(p)
}

pub fn inspect(path: &str) -> Result<AppReport, String> {
    let app = validate_app(path)?;
    let contents = app.join("Contents");
    let mut r = AppReport { path: path.into(), name: app.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), ..Default::default() };

    // Identité
    if let Ok(info) = plist::Value::from_file(contents.join("Info.plist")) {
        if let Some(d) = info.as_dictionary() {
            let s = |k: &str| d.get(k).and_then(|v| v.as_string()).map(str::to_string);
            if let Some(n) = s("CFBundleDisplayName").or_else(|| s("CFBundleName")) { r.name = n; }
            r.bundle_id = s("CFBundleIdentifier");
            r.version = match (s("CFBundleShortVersionString"), s("CFBundleVersion")) {
                (Some(a), Some(b)) => Some(format!("{a} ({b})")),
                (a, b) => a.or(b),
            };
            r.minimum_system = s("LSMinimumSystemVersion");
            let mut usages: Vec<Pair> = d.iter()
                .filter(|(k, _)| k.ends_with("UsageDescription"))
                .map(|(k, v)| Pair { key: k.clone(), value: v.as_string().unwrap_or("").to_string() })
                .collect();
            usages.sort_by(|a, b| a.key.cmp(&b.key));
            r.privacy_usages = usages;
            r.uses_sparkle = d.contains_key("SUFeedURL");
        }
    }

    // Signature et Gatekeeper (codesign et spctl écrivent sur la sortie d'erreur)
    let run = |prog: &str, args: &[&str]| process::run(prog, args, &[]).ok();
    if let Some(details) = run("/usr/bin/codesign", &["-dv", "--verbose=4", path]) {
        let (sig, auths, team, runtime, signed_at, archs) = parse_signature(&details.combined);
        r.signature = Some(sig);
        r.authorities = auths;
        r.team_id = team;
        r.hardened_runtime = runtime;
        r.signed_at = signed_at;
        r.architectures = archs;
    }
    if r.signature != Some(Signature::Unsigned) {
        if let Some(verify) = run("/usr/bin/codesign", &["--verify", "--deep", "--strict", path]) {
            r.signature_valid = Some(verify.success);
            if !verify.success { r.signature_error = verify.combined.lines().next().map(str::to_string); }
        }
    }
    if let Some(assess) = run("/usr/sbin/spctl", &["--assess", "-vv", "--type", "execute", path]) {
        r.gatekeeper = Some(parse_gatekeeper(&assess.combined, assess.success));
    }
    if let Some(ent) = run("/usr/bin/codesign", &["-d", "--entitlements", "-", "--xml", path]) {
        r.entitlements = parse_entitlements(&ent.stdout);
    }
    if let Some(q) = run("/usr/bin/xattr", &["-p", "com.apple.quarantine", path]) {
        if q.success { r.quarantine = Some(parse_quarantine(q.stdout.trim())); }
    }
    if let Some(du) = run("/usr/bin/du", &["-sk", path]) {
        r.size_bytes = du.stdout.split_whitespace().next().and_then(|k| k.parse::<u64>().ok()).map(|k| k * 1024);
    }

    // Composants embarqués
    r.login_items = names(&contents.join("Library/LoginItems"));
    r.launch_services = [names(&contents.join("Library/LaunchServices")), names(&contents.join("Library/LaunchDaemons")), names(&contents.join("Library/LaunchAgents"))].concat();
    r.system_extensions = names(&contents.join("Library/SystemExtensions"));
    let frameworks = names(&contents.join("Frameworks"));
    r.framework_count = frameworks.len();
    r.uses_sparkle |= frameworks.iter().any(|f| f.starts_with("Sparkle"));
    r.is_from_app_store = contents.join("_MASReceipt").exists();
    if r.is_from_app_store && matches!(r.signature, Some(Signature::Unknown) | None) {
        r.signature = Some(Signature::AppStore);
    }
    Ok(r)
}

/// Retire l'attribut de quarantaine de l'app et de son contenu (droits administrateur si besoin).
pub fn remove_quarantine(path: &str) -> Result<(), String> {
    validate_app(path)?;
    let out = process::run("/usr/bin/xattr", &["-dr", "com.apple.quarantine", path], &[]).map_err(|e| e.to_string())?;
    if out.success {
        return Ok(());
    }
    privileged::run(&format!("/usr/bin/xattr -dr com.apple.quarantine {}", process::shell_quote(path))).map(|_| ())
}

/// Les trois vérifications de référence, lancées telles quelles dans le terminal.
pub fn terminal_checks(path: &str) -> Result<String, String> {
    validate_app(path)?;
    let p = process::shell_quote(path);
    let checks = [
        ("Gatekeeper : App Store ou notarisation", format!("/usr/sbin/spctl --assess -vv {p} 2>&1")),
        ("Droits : bac à sable (app-sandbox => true)", format!("/usr/bin/codesign -d --entitlements - --xml {p} 2>/dev/null | /usr/bin/plutil -p - 2>&1 || echo '(aucun droit déclaré : pas de bac à sable)'")),
        ("Signataire", format!("/usr/bin/codesign -dv --verbose=2 {p} 2>&1 | /usr/bin/grep Authority || echo '(non signée)'")),
    ];
    Ok(checks.iter().map(|(title, cmd)| format!("printf '\\n\\033[1m== %s ==\\033[0m\\n' {}; {cmd}", process::shell_quote(title))).collect::<Vec<_>>().join("; "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures() {
        let dev = "Executable=/Applications/Foo.app/Contents/MacOS/Foo\nFormat=app bundle with Mach-O universal (x86_64 arm64)\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1\nAuthority=Developer ID Application: Foo SAS (ABCDE12345)\nAuthority=Developer ID Certification Authority\nAuthority=Apple Root CA\nTimestamp=3 nov. 2026 at 10:00:00\nTeamIdentifier=ABCDE12345";
        let (sig, auths, team, runtime, _, archs) = parse_signature(dev);
        assert_eq!(sig, Signature::DeveloperId { name: "Foo SAS (ABCDE12345)".into() });
        assert_eq!(auths.len(), 3);
        assert_eq!(team.as_deref(), Some("ABCDE12345"));
        assert!(runtime);
        assert_eq!(archs, vec!["x86_64", "arm64"]);
        assert_eq!(parse_signature("Authority=Software Signing\nAuthority=Apple Code Signing Certification Authority\nAuthority=Apple Root CA").0, Signature::Apple);
        assert_eq!(parse_signature("Signature=adhoc\nTeamIdentifier=not set").0, Signature::AdHoc);
        assert_eq!(parse_signature("Authority=Aervorn Code Signing").0, Signature::SelfSigned { name: "Aervorn Code Signing".into() });
        assert_eq!(parse_signature("code object is not signed at all").0, Signature::Unsigned);
    }

    #[test]
    fn gatekeeper_sources() {
        assert_eq!(parse_gatekeeper("/A.app: accepted\nsource=Notarized Developer ID", true), Gatekeeper::Notarized);
        assert_eq!(parse_gatekeeper("/A.app: accepted\nsource=Mac App Store", true), Gatekeeper::AppStore);
        assert_eq!(parse_gatekeeper("/A.app: rejected\nsource=no usable signature", false), Gatekeeper::Rejected { reason: Some("no usable signature".into()) });
        assert_eq!(parse_gatekeeper("", false), Gatekeeper::Unknown);
    }

    #[test]
    fn entitlements_and_quarantine() {
        let xml = "Executable=/A\n<?xml version=\"1.0\" encoding=\"UTF-8\"?><!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\"><plist version=\"1.0\"><dict><key>com.apple.security.app-sandbox</key><true/><key>com.apple.security.application-groups</key><array><string>a</string><string>b</string></array></dict></plist>";
        let e = parse_entitlements(xml);
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].value, "true");
        assert_eq!(e[1].value, "a, b");
        let q = parse_quarantine("0083;6720a1b2;Safari;1234-ABCD");
        assert_eq!(q.agent.as_deref(), Some("Safari"));
        assert_eq!(q.date, Some(0x6720a1b2));
    }

    #[test]
    fn only_apps_are_accepted() {
        assert!(validate_app("relative.app").is_err());
        assert!(validate_app("/etc/hosts").is_err());
    }
}
