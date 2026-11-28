//! Vérifications de sécurité inspirées de SilentKnight (portage de SecurityChecker.swift).
//!
//! Chaque vérification est une fonction pure qui lit la sortie d'un outil système : elles sont
//! testées sur des sorties réelles. Les commandes qui demandent sudo (XProtect sur iCloud,
//! installer une mise à jour) passent par le terminal intégré, où Touch ID fonctionne.

use super::{raw, t, tf, Text};
use crate::sys::process;
use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Good,
    Info,
    Warning,
    Bad,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub id: &'static str,
    pub title: Text,
    /// Nom d'icône (SF Symbols de l'app Swift ; la page le traduit).
    pub symbol: &'static str,
    pub level: Level,
    pub value: Text,
    /// Lignes d'explication ; chaque ligne est une suite de textes mis bout à bout.
    pub detail: Vec<Vec<Text>>,
}

fn check(id: &'static str, title: Text, symbol: &'static str, level: Level, value: &str) -> Check {
    Check { id, title, symbol, level, value: t(value), detail: Vec::new() }
}

fn line(text: Text) -> Vec<Text> {
    vec![text]
}

// ---- Vérifications (sorties d'outils → résultat) ---------------------------------------------

pub fn sip(output: &str) -> Check {
    let out = output.to_lowercase();
    let mut c = check("sip", t("Protection de l'intégrité du système (SIP)"), "lock.shield", Level::Unknown, "Inconnue");
    if out.contains("status: enabled") {
        c.level = Level::Good;
        c.value = t("Activée");
        if out.contains("custom configuration") || out.contains("disabled") {
            c.level = Level::Warning;
            c.value = t("Partielle");
            c.detail.push(line(t("SIP est activée avec une configuration personnalisée : certaines protections sont coupées.")));
        }
    } else if out.contains("status: disabled") {
        c.level = Level::Bad;
        c.value = t("Désactivée");
        c.detail.push(line(t("Réactive-la depuis la récupération macOS avec « csrutil enable ».")));
    }
    c
}

pub fn signed_system_volume(output: &str) -> Check {
    let out = output.to_lowercase();
    let mut c = check("ssv", t("Volume système signé (SSV)"), "checkmark.seal", Level::Unknown, "Inconnu");
    if out.contains("enabled") {
        c.level = Level::Good;
        c.value = t("Activé");
    } else if out.contains("disabled") {
        c.level = Level::Bad;
        c.value = t("Désactivé");
        c.detail.push(line(t("Le volume système n'est plus vérifié cryptographiquement au démarrage.")));
    }
    c
}

pub fn gatekeeper(output: &str) -> Check {
    let out = output.to_lowercase();
    let mut c = check("gatekeeper", raw("Gatekeeper"), "hand.raised", Level::Unknown, "Inconnu");
    if out.contains("assessments enabled") {
        c.level = Level::Good;
        c.value = t("Activé");
    } else if out.contains("assessments disabled") {
        c.level = Level::Bad;
        c.value = t("Désactivé");
        c.detail.push(line(t("Les apps téléchargées ne sont plus vérifiées avant leur ouverture.")));
    }
    c
}

pub fn file_vault(output: &str) -> Check {
    let mut c = check("filevault", raw("FileVault"), "lock.doc", Level::Unknown, "Inconnu");
    if output.contains("FileVault is On") {
        c.level = Level::Good;
        c.value = t("Activé");
    } else if output.contains("FileVault is Off") {
        c.level = Level::Warning;
        c.value = t("Désactivé");
        c.detail.push(line(t("Le disque n'est pas chiffré : quelqu'un qui a ton Mac en main peut lire tes fichiers.")));
    }
    if output.contains("Encryption in progress") || output.contains("Decryption in progress") {
        c.level = Level::Info;
        c.value = t("En cours");
        c.detail = vec![line(raw(output.trim()))];
    }
    c
}

pub fn firewall(output: &str) -> Check {
    let out = output.to_lowercase();
    let mut c = check("firewall", t("Coupe-feu"), "flame", Level::Unknown, "Inconnu");
    if out.contains("enabled") {
        c.level = Level::Good;
        c.value = t("Activé");
    } else if out.contains("disabled") {
        c.level = Level::Warning;
        c.value = t("Désactivé");
        c.detail.push(line(t("À activer dans Réglages Système › Réseau › Coupe-feu, surtout sur un réseau public.")));
    }
    c
}

/// Réglages de Mises à jour automatiques. Clé absente = réglage par défaut (activé).
pub fn automatic_updates(prefs: &plist::Dictionary) -> Check {
    let enabled = |key: &str| prefs.get(key).and_then(|v| v.as_boolean()).unwrap_or(true);
    let mut off = Vec::new();
    if !enabled("AutomaticCheckEnabled") { off.push("la recherche automatique"); }
    if !enabled("ConfigDataInstall") { off.push("les fichiers de sécurité (XProtect…)"); }
    if !enabled("CriticalUpdateInstall") { off.push("les réponses de sécurité"); }
    let mut c = check("autoupdate", t("Mises à jour de sécurité automatiques"), "arrow.triangle.2.circlepath", Level::Good, "Activées");
    if !off.is_empty() {
        c.level = Level::Warning;
        c.value = t("Partielles");
        c.detail.push(line(tf(
            "Désactivé : {{0}}. Réactive-les dans Réglages Système › Général › Mise à jour de logiciels.",
            &[format!("@tl:{}", off.join("|"))],
        )));
    }
    c
}

#[derive(Debug, Clone)]
pub struct InstallRecord {
    pub date: i64,
    pub name: String,
    pub version: Option<String>,
}

/// Au-delà, une absence de mise à jour de XProtect devient suspecte
/// (Apple publie en général une nouvelle version toutes les une à trois semaines).
pub const STALE_AFTER_DAYS: i64 = 45;

fn days_since(date: i64, now: i64) -> i64 {
    (now - date) / 86_400
}

/// `xprotect version` : « Version: 5371 Installed: … ».
pub fn xprotect_version(output: &str) -> Option<String> {
    let rest = output.split("Version:").nth(1)?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    (!digits.is_empty()).then_some(digits)
}

pub fn xprotect(version: Option<String>, history: &[InstallRecord], now: i64) -> Check {
    let mut c = check("xprotect", raw("XProtect"), "shield.lefthalf.filled", Level::Good, "Inconnue");
    let known = version.is_some();
    if let Some(v) = version {
        c.value = raw(&v);
    }
    let last = history.iter().rev().find(|r| r.name.starts_with("XProtectPlistConfigData") || r.name == "XProtectCloudKitUpdate");
    if let Some(last) = last {
        let key = if last.name == "XProtectCloudKitUpdate" { "Mis à jour {{0}} (par iCloud)" } else { "Mis à jour {{0}} (par Mise à jour de logiciels)" };
        let mut parts = vec![tf(key, &[format!("@date:{}", last.date)])];
        if days_since(last.date, now) > STALE_AFTER_DAYS {
            c.level = Level::Warning;
            parts.push(tf(". Aucune mise à jour depuis plus de {{0}} jours : lance « Vérifier sur iCloud ».", &[STALE_AFTER_DAYS.to_string()]));
        }
        c.detail.push(parts);
    } else if !known {
        c.level = Level::Unknown;
    }
    c
}

pub fn xprotect_remediator(version: Option<String>, history: &[InstallRecord]) -> Check {
    let mut c = check("xpr", t("XProtect Remediator"), "cross.case", Level::Good, "Inconnue");
    let mut known = false;
    if let Some(v) = version {
        c.value = raw(&v);
        known = true;
    }
    if let Some(last) = history.iter().rev().find(|r| r.name.starts_with("XProtectPayloads")) {
        if !known {
            if let Some(v) = &last.version {
                c.value = raw(v);
                known = true;
            }
        }
        c.detail.push(line(tf("Mis à jour {{0}}", &[format!("@date:{}", last.date)])));
    }
    if !known {
        c.level = Level::Unknown;
    }
    c
}

/// « Oui », « Yes », « Ja »… (valeurs localisées de system_profiler).
fn is_affirmative(value: &str) -> bool {
    ["oui", "yes", "ja", "sí", "si", "sì", "sim", "да", "はい", "是"].contains(&value.to_lowercase().as_str())
}

/// Démarrage sécurisé et firmware, d'après `system_profiler SPiBridgeDataType -json`
/// (Mac Apple Silicon) et, à défaut, la Boot ROM de `SPHardwareDataType`.
pub fn boot_policy(bridge: &serde_json::Value, hardware: &serde_json::Value) -> (Check, Check) {
    let mut boot = check("secureboot", t("Démarrage sécurisé"), "power", Level::Unknown, "Inconnu");
    let mut firmware = check("firmware", raw("Firmware"), "memorychip", Level::Info, "Inconnu");
    let get = |v: &serde_json::Value, k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);

    if let Some(secure_boot) = get(bridge, "ibridge_secure_boot") {
        boot.value = raw(&secure_boot);
        let lower = secure_boot.to_lowercase();
        let full = ["maximale", "full", "complète", "complete"].iter().any(|w| lower.contains(w));
        boot.level = if full { Level::Good } else { Level::Warning };
        if !full {
            boot.detail.push(line(t("Le Mac démarre avec une sécurité réduite (souvent pour une extension noyau). À remettre en sécurité maximale depuis la récupération si ce n'est plus nécessaire.")));
        }
        let mut extras = Vec::new();
        if let Some(ctrr) = get(bridge, "ibridge_sb_ctrr") { extras.push(tf("Kernel CTRR : {{0}}", &[ctrr])); }
        if let Some(args) = get(bridge, "ibridge_sb_boot_args") { extras.push(tf("Filtrage des arguments : {{0}}", &[args])); }
        if let Some(kext) = get(bridge, "ibridge_sb_other_kext") {
            if is_affirmative(&kext) { boot.level = boot.level.max(Level::Warning); }
            extras.push(tf("Toutes extensions noyau autorisées : {{0}}", &[kext]));
        }
        if !extras.is_empty() {
            let mut joined = Vec::new();
            for (i, e) in extras.into_iter().enumerate() {
                if i > 0 { joined.push(raw(" · ")); }
                joined.push(e);
            }
            boot.detail.push(joined);
        }
    }
    if let Some(build) = get(bridge, "ibridge_build") {
        firmware.value = raw(&build.replace("mBoot-", ""));
    } else {
        if let Some(rom) = get(hardware, "boot_rom_version") { firmware.value = raw(&rom); }
        if boot.value == t("Inconnu") {
            boot.level = Level::Info;
            boot.detail.push(line(t("Non disponible sur ce Mac.")));
        }
    }
    (boot, firmware)
}

/// Analyses de XProtect Remediator dans le journal (`log show --style ndjson`).
pub fn remediator_scans(ndjson: &str) -> (Level, Vec<Text>) {
    let (mut sessions, mut checks, mut failures) = (0, 0, 0);
    let mut threats = Vec::new();
    for l in ndjson.lines() {
        let Ok(event) = serde_json::from_str::<serde_json::Value>(l) else { continue };
        let Some(process) = event.get("processImagePath").and_then(|v| v.as_str()).and_then(|p| p.rsplit('/').next()) else { continue };
        let Some(message) = event.get("eventMessage").and_then(|v| v.as_str()).and_then(|m| serde_json::from_str::<serde_json::Value>(m).ok()) else { continue };
        let status = message.get("status_message").and_then(|v| v.as_str()).unwrap_or("");
        // Le chef d'orchestre lance une série d'analyses ; chaque module en rend compte ensuite.
        if process == "XProtectRemediatorConductor" {
            sessions += 1;
            continue;
        }
        checks += 1;
        let plugin = process.replace("XProtectRemediator", "");
        match status {
            "Success" | "NoThreatDetected" => {}
            s if s.to_lowercase().contains("threat") || s.to_lowercase().contains("remediat") => threats.push(format!("{plugin} : {s}")),
            _ => failures += 1,
        }
    }
    if sessions + checks == 0 {
        return (Level::Info, vec![t("Aucune analyse dans le journal des 36 dernières heures.")]);
    }
    let mut parts = vec![tf("36 dernières heures : {{0}} séries d'analyses, {{1}} contrôles", &[sessions.to_string(), checks.to_string()])];
    if failures > 0 {
        parts.push(tf(", {{0}} interrompus ou en erreur", &[failures.to_string()]));
    }
    if !threats.is_empty() {
        parts.push(t(".\nMenaces signalées : "));
        parts.push(raw(&threats.join(", ")));
        return (Level::Bad, parts);
    }
    parts.push(t(", aucune menace."));
    (Level::Good, parts)
}

// ---- Mises à jour en attente ------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUpdate {
    pub label: String,
    pub title: String,
    pub version: Option<String>,
    /// macOS lui-même (redémarrage) : laissé à Réglages Système.
    pub is_mac_os: bool,
    pub needs_restart: bool,
}

/// Sortie de `softwareupdate --list` :
///   * Label: XProtectPlistConfigData_10_15-5331
///       Title: XProtectPlistConfigData, Version: 5331, Size: 1204KiB, Recommended: YES,
pub fn parse_updates(output: &str) -> Vec<PendingUpdate> {
    let lines: Vec<&str> = output.lines().collect();
    let mut updates = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        let Some(pos) = l.find("* Label: ") else { continue };
        let label = l[pos + 9..].trim().to_string();
        let details = lines.get(i + 1).copied().unwrap_or("");
        let field = |name: &str| {
            details.split(',').find_map(|part| {
                let (k, v) = part.split_once(':')?;
                (k.trim() == name).then(|| v.trim().to_string())
            })
        };
        let title = field("Title").unwrap_or_else(|| label.clone());
        updates.push(PendingUpdate {
            is_mac_os: title.starts_with("macOS"),
            needs_restart: field("Action").unwrap_or_default().to_lowercase().contains("restart"),
            version: field("Version"),
            title,
            label,
        });
    }
    updates
}

/// Résultat de `softwareupdate --list` : Ok(liste) ou Err(message).
pub fn interpret_updates(output: &str, status_ok: bool) -> Result<Vec<PendingUpdate>, String> {
    if output.contains("No new software available") {
        Ok(Vec::new())
    } else if output.contains("* Label:") {
        Ok(parse_updates(output))
    } else if output.trim().is_empty() {
        Err(format!("softwareupdate n'a rien renvoyé ({}).", if status_ok { "code 0" } else { "erreur" }))
    } else {
        Err(output.trim().to_string())
    }
}

// ---- Exécution --------------------------------------------------------------------------------

fn output(program: &str, args: &[&str]) -> String {
    process::run(program, args, &[]).map(|o| o.combined).unwrap_or_default()
}

fn system_profiler(data_type: &str) -> serde_json::Value {
    let out = process::run("/usr/sbin/system_profiler", &[data_type, "-json"], &[]).map(|o| o.stdout).unwrap_or_default();
    serde_json::from_str::<serde_json::Value>(&out)
        .ok()
        .and_then(|v| v.get(data_type)?.get(0).cloned())
        .unwrap_or(serde_json::Value::Null)
}

pub fn bundle_version(bundle: &str) -> Option<String> {
    let info = plist::Value::from_file(format!("{bundle}/Contents/Info.plist")).ok()?;
    let dict = info.as_dictionary()?;
    dict.get("CFBundleShortVersionString").or_else(|| dict.get("CFBundleVersion"))?.as_string().map(str::to_string)
}

/// Historique des installations (/Library/Receipts/InstallHistory.plist), du plus ancien au plus récent.
pub fn install_history() -> Vec<InstallRecord> {
    let Ok(value) = plist::Value::from_file("/Library/Receipts/InstallHistory.plist") else { return Vec::new() };
    let mut records: Vec<InstallRecord> = value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let d = entry.as_dictionary()?;
            let date: SystemTime = d.get("date")?.as_date()?.into();
            Some(InstallRecord {
                date: date.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64,
                name: d.get("displayName")?.as_string()?.to_string(),
                version: d.get("displayVersion").and_then(|v| v.as_string()).map(str::to_string),
            })
        })
        .collect();
    records.sort_by_key(|r| r.date);
    records
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Les dix vérifications, dans l'ordre de l'app Swift. Quelques secondes (system_profiler).
pub fn check_all() -> Vec<Check> {
    let history = install_history();
    let prefs = plist::Value::from_file("/Library/Preferences/com.apple.SoftwareUpdate.plist")
        .ok()
        .and_then(|v| v.into_dictionary())
        .unwrap_or_default();
    let xprotect_v = if std::path::Path::new("/usr/bin/xprotect").exists() {
        xprotect_version(&output("/usr/bin/xprotect", &["version"]))
    } else {
        None
    }
    .or_else(|| bundle_version("/Library/Apple/System/Library/CoreServices/XProtect.bundle"));
    let (boot, firmware) = boot_policy(&system_profiler("SPiBridgeDataType"), &system_profiler("SPHardwareDataType"));
    vec![
        sip(&output("/usr/bin/csrutil", &["status"])),
        signed_system_volume(&output("/usr/bin/csrutil", &["authenticated-root", "status"])),
        boot,
        gatekeeper(&output("/usr/sbin/spctl", &["--status"])),
        file_vault(&output("/usr/bin/fdesetup", &["status"])),
        firewall(&output("/usr/libexec/ApplicationFirewall/socketfilterfw", &["--getglobalstate"])),
        automatic_updates(&prefs),
        xprotect(xprotect_v, &history, now()),
        xprotect_remediator(bundle_version("/Library/Apple/System/Library/CoreServices/XProtect.app"), &history),
        firmware,
    ]
}

/// Lecture du journal (quelques secondes) : complète la carte XProtect Remediator.
pub fn read_remediator_scans() -> (Level, Vec<Text>) {
    remediator_scans(&output("/usr/bin/log", &[
        "show", "--last", "36h", "--style", "ndjson",
        "--predicate", r#"subsystem == "com.apple.XProtectFramework.PluginAPI" && category == "XPEvent.structured""#,
    ]))
}

pub fn list_updates() -> Result<Vec<PendingUpdate>, String> {
    let out = process::run("/usr/sbin/softwareupdate", &["--list", "--include-config-data"], &[]).map_err(|e| e.to_string())?;
    interpret_updates(&out.combined, out.success)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sip_states() {
        assert_eq!(sip("System Integrity Protection status: enabled.").level, Level::Good);
        assert_eq!(sip("System Integrity Protection status: disabled.").level, Level::Bad);
        let custom = "System Integrity Protection status: enabled (Custom Configuration).\n\nConfiguration:\n\tKext Signing: disabled";
        assert_eq!(sip(custom).level, Level::Warning);
        assert_eq!(sip("").level, Level::Unknown);
    }

    #[test]
    fn simple_checks() {
        assert_eq!(gatekeeper("assessments enabled").level, Level::Good);
        assert_eq!(gatekeeper("assessments disabled").level, Level::Bad);
        assert_eq!(file_vault("FileVault is On.").level, Level::Good);
        assert_eq!(file_vault("FileVault is Off.").level, Level::Warning);
        assert_eq!(file_vault("FileVault is On.\nEncryption in progress: Percent completed = 12").level, Level::Info);
        assert_eq!(firewall("Firewall is enabled. (State = 1)").level, Level::Good);
        assert_eq!(firewall("Firewall is disabled. (State = 0)").level, Level::Warning);
        assert_eq!(signed_system_volume("Authenticated Root status: enabled").level, Level::Good);
    }

    #[test]
    fn automatic_updates_defaults_to_enabled() {
        assert_eq!(automatic_updates(&plist::Dictionary::new()).level, Level::Good);
        let mut prefs = plist::Dictionary::new();
        prefs.insert("ConfigDataInstall".into(), plist::Value::Boolean(false));
        let c = automatic_updates(&prefs);
        assert_eq!(c.level, Level::Warning);
        assert_eq!(c.detail[0][0].args, vec!["@tl:les fichiers de sécurité (XProtect…)".to_string()]);
    }

    #[test]
    fn xprotect_staleness() {
        let now = 100 * 86_400;
        let recent = vec![InstallRecord { date: now - 3 * 86_400, name: "XProtectPlistConfigData".into(), version: None }];
        assert_eq!(xprotect(Some("5371".into()), &recent, now).level, Level::Good);
        let old = vec![InstallRecord { date: now - 60 * 86_400, name: "XProtectCloudKitUpdate".into(), version: None }];
        let c = xprotect(Some("5300".into()), &old, now);
        assert_eq!(c.level, Level::Warning);
        assert_eq!(c.detail[0][0].key, "Mis à jour {{0}} (par iCloud)");
        assert_eq!(xprotect(None, &[], now).level, Level::Unknown);
        assert_eq!(xprotect_version("Version: 5371 Installed: 2026-11-03").as_deref(), Some("5371"));
    }

    #[test]
    fn boot_policy_apple_silicon() {
        let bridge = serde_json::json!({ "ibridge_secure_boot": "Sécurité maximale", "ibridge_build": "mBoot-13822.1.2", "ibridge_sb_other_kext": "Non" });
        let (boot, firmware) = boot_policy(&bridge, &serde_json::Value::Null);
        assert_eq!(boot.level, Level::Good);
        assert_eq!(firmware.value, raw("13822.1.2"));
        let reduced = serde_json::json!({ "ibridge_secure_boot": "Sécurité réduite" });
        assert_eq!(boot_policy(&reduced, &serde_json::Value::Null).0.level, Level::Warning);
        let (intel, rom) = boot_policy(&serde_json::Value::Null, &serde_json::json!({ "boot_rom_version": "2020.1" }));
        assert_eq!(intel.level, Level::Info);
        assert_eq!(rom.value, raw("2020.1"));
    }

    #[test]
    fn remediator_log() {
        let ev = |process: &str, status: &str| serde_json::json!({
            "processImagePath": format!("/Library/Apple/System/Library/CoreServices/XProtect.app/Contents/MacOS/{process}"),
            "eventMessage": serde_json::json!({ "status_message": status }).to_string(),
        }).to_string();
        let log = [ev("XProtectRemediatorConductor", ""), ev("XProtectRemediatorAdload", "NoThreatDetected"), ev("XProtectRemediatorPirrit", "Success")].join("\n");
        let (level, parts) = remediator_scans(&log);
        assert_eq!(level, Level::Good);
        assert_eq!(parts[0].args, vec!["1".to_string(), "2".to_string()]);
        let bad = [ev("XProtectRemediatorAdload", "ThreatDetected")].join("\n");
        assert_eq!(remediator_scans(&bad).0, Level::Bad);
        assert_eq!(remediator_scans("").0, Level::Info);
    }

    #[test]
    fn updates_are_parsed() {
        let out = "Software Update Tool\n\nFinding available software\nSoftware Update found the following new or updated software:\n* Label: XProtectPlistConfigData_10_15-5331\n\tTitle: XProtectPlistConfigData, Version: 5331, Size: 1204KiB, Recommended: YES,\n* Label: macOS Tahoe 27.2.2-25C80\n\tTitle: macOS Tahoe 27.2.2, Version: 27.2.2, Size: 1300000KiB, Recommended: YES, Action: restart,\n";
        let updates = interpret_updates(out, true).unwrap();
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].version.as_deref(), Some("5331"));
        assert!(!updates[0].is_mac_os);
        assert!(updates[1].is_mac_os && updates[1].needs_restart);
        assert_eq!(interpret_updates("No new software available.", true).unwrap().len(), 0);
        assert!(interpret_updates("", false).is_err());
    }
}
