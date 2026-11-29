//! VirusTotal (API publique v3) : empreinte SHA-256 d'un fichier, rapport des antivirus,
//! envoi d'un fichier inconnu sur demande.
//!
//! - Requêtes par /usr/bin/curl, comme le reste d'Octopus. La clé passe par l'entrée standard
//!   (`--config -`), jamais dans les arguments : `ps` les montre à tout le monde.
//! - Clé gardée dans le Trousseau de macOS, jamais renvoyée à la page.
//! - API publique : 4 requêtes par minute, 500 par jour, usage non commercial. Les appels sont
//!   espacés de 15 s ici, quel que soit le nombre de fichiers demandés par la page.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const API: &str = "https://www.virustotal.com/api/v3";
/// Au-delà, il faut demander une adresse d'envoi (upload_url).
const DIRECT_UPLOAD_MAX: u64 = 32 * 1024 * 1024;
/// Plafond de l'API, même avec upload_url.
const UPLOAD_MAX: u64 = 650 * 1024 * 1024;
const SPACING: Duration = Duration::from_secs(15);
/// Seuls hôtes qui reçoivent la clé : l'API, et celui des gros envois (upload_url).
const HOSTS: &[&str] = &["https://www.virustotal.com/", "https://bigfiles.virustotal.com/"];

// Messages : clés de traduction côté page (texte français).
pub const ERR_NO_KEY: &str = "Ajoute ta clé API VirusTotal.";
pub const ERR_BAD_KEY: &str = "VirusTotal refuse la clé API : vérifie-la dans ton compte VirusTotal.";
pub const ERR_QUOTA: &str = "Limite de VirusTotal atteinte (4 requêtes par minute, 500 par jour). Réessaie plus tard.";
pub const ERR_FOLDER: &str = "VirusTotal analyse des fichiers, pas des dossiers.";
pub const ERR_MISSING: &str = "Fichier introuvable.";
pub const ERR_TOO_BIG: &str = "Fichier trop gros pour VirusTotal (650 Mo au plus).";
pub const ERR_KEY_FORMAT: &str = "Une clé API VirusTotal fait 64 caractères (chiffres et lettres de a à f).";

// ---- Fichier à analyser ----

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hashed {
    /// Ce que l'utilisateur a choisi (une app reste l'app).
    pub path: String,
    /// Fichier réellement analysé (exécutable principal pour une app).
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

/// Fichier analysé pour `path` : le fichier lui-même, ou l'exécutable principal d'une app.
fn resolve(path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(ERR_MISSING.into());
    }
    if p.is_dir() {
        if p.extension().is_some_and(|e| e == "app") {
            return app_executable(p);
        }
        return Err(ERR_FOLDER.into());
    }
    if p.is_file() { Ok(p.to_path_buf()) } else { Err(ERR_MISSING.into()) }
}

fn app_executable(app: &Path) -> Result<PathBuf, String> {
    let info = plist::Value::from_file(app.join("Contents/Info.plist")).map_err(|_| ERR_MISSING.to_string())?;
    let name = info
        .as_dictionary()
        .and_then(|d| d.get("CFBundleExecutable"))
        .and_then(|v| v.as_string())
        .filter(|n| !n.is_empty() && !n.contains('/'))
        .ok_or_else(|| ERR_MISSING.to_string())?;
    let exe = app.join("Contents/MacOS").join(name);
    if exe.is_file() { Ok(exe) } else { Err(ERR_MISSING.into()) }
}

/// « e3b0…b855  /chemin » → empreinte en minuscules.
fn parse_shasum(output: &str) -> Option<String> {
    let hash = output.split_whitespace().next()?.to_ascii_lowercase();
    is_sha256(&hash).then_some(hash)
}

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn hash(path: &str) -> Result<Hashed, String> {
    let file = resolve(path)?;
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    let file_str = file.to_string_lossy().into_owned();
    // Chemin absolu : shasum ne peut pas le prendre pour une option
    let out = crate::sys::process::run("/usr/bin/shasum", &["-a", "256", &file_str], &[]).map_err(|e| e.to_string())?;
    let sha256 = parse_shasum(&out.stdout).ok_or_else(|| out.combined.trim().to_string())?;
    Ok(Hashed { path: path.to_string(), file: file_str, size, sha256 })
}

// ---- Rapports ----

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub malicious: u32,
    pub suspicious: u32,
    pub undetected: u32,
    pub harmless: u32,
    /// Type de fichier que l'antivirus ne sait pas lire.
    pub unsupported: u32,
    pub failed: u32,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub name: String,
    /// « malicious », « suspicious », « undetected », « harmless », « type-unsupported »…
    pub category: String,
    /// Nom de la menace détectée.
    pub result: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub sha256: String,
    pub name: Option<String>,
    pub type_description: Option<String>,
    pub size: Option<u64>,
    /// Secondes Unix.
    pub last_analysis: Option<i64>,
    pub first_seen: Option<i64>,
    pub times_submitted: Option<u64>,
    pub reputation: Option<i64>,
    pub tags: Vec<String>,
    pub stats: Stats,
    /// Détections d'abord, puis par nom.
    pub engines: Vec<Engine>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Lookup {
    Found { report: Box<Report> },
    /// VirusTotal n'a jamais vu ce fichier.
    Unknown,
}

fn count(v: &Value, key: &str) -> u32 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0) as u32
}

fn rank(category: &str) -> u8 {
    match category {
        "malicious" => 0,
        "suspicious" => 1,
        _ => 2,
    }
}

/// `data.attributes` d'un objet « file » de l'API v3.
fn parse_report(sha256: &str, attributes: &Value) -> Report {
    let a = attributes;
    let s = &a["last_analysis_stats"];
    let mut engines: Vec<Engine> = a["last_analysis_results"]
        .as_object()
        .map(|m| {
            m.iter()
                .map(|(key, r)| Engine {
                    name: r["engine_name"].as_str().unwrap_or(key).to_string(),
                    category: r["category"].as_str().unwrap_or("").to_string(),
                    result: r["result"].as_str().map(str::to_string),
                })
                .collect()
        })
        .unwrap_or_default();
    engines.sort_by(|x, y| rank(&x.category).cmp(&rank(&y.category)).then_with(|| x.name.to_lowercase().cmp(&y.name.to_lowercase())));
    Report {
        sha256: a["sha256"].as_str().unwrap_or(sha256).to_string(),
        name: a["meaningful_name"].as_str().map(str::to_string),
        type_description: a["type_description"].as_str().map(str::to_string),
        size: a["size"].as_u64(),
        last_analysis: a["last_analysis_date"].as_i64(),
        first_seen: a["first_submission_date"].as_i64(),
        times_submitted: a["times_submitted"].as_u64(),
        reputation: a["reputation"].as_i64(),
        tags: a["tags"].as_array().map(|t| t.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default(),
        stats: Stats {
            malicious: count(s, "malicious"),
            suspicious: count(s, "suspicious"),
            undetected: count(s, "undetected"),
            harmless: count(s, "harmless"),
            unsupported: count(s, "type-unsupported"),
            failed: count(s, "failure") + count(s, "timeout") + count(s, "confirmed-timeout"),
        },
        engines,
    }
}

// ---- Appels à l'API ----

static LAST_CALL: Mutex<Option<Instant>> = Mutex::new(None);

/// Attend son tour : un appel toutes les 15 s au plus (4 par minute). `on_wait` reçoit l'attente
/// avant qu'elle commence, pour que la page l'affiche.
fn wait_turn(on_wait: &dyn Fn(Duration)) {
    let mut last = LAST_CALL.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(at) = *last {
        let elapsed = at.elapsed();
        if elapsed < SPACING {
            on_wait(SPACING - elapsed);
            std::thread::sleep(SPACING - elapsed);
        }
    }
    *last = Some(Instant::now());
}

fn no_wait(_: Duration) {}

/// Erreur selon le code HTTP, ou None si la réponse est exploitable.
fn http_error(status: u16, body: &str) -> Option<String> {
    match status {
        200..=299 => None,
        401 | 403 => Some(ERR_BAD_KEY.into()),
        429 => Some(ERR_QUOTA.into()),
        _ => {
            let message = serde_json::from_str::<Value>(body).ok().and_then(|v| v["error"]["message"].as_str().map(str::to_string));
            Some(format!("VirusTotal : {}", message.unwrap_or_else(|| format!("HTTP {status}"))))
        }
    }
}

/// « corps\n200 » (option -w de curl) → (200, corps).
fn split_status(output: &str) -> Option<(u16, &str)> {
    let (body, code) = output.rsplit_once('\n')?;
    Some((code.trim().parse().ok()?, body))
}

/// Requête à VirusTotal. `args` : options de curl en plus (méthode, formulaire), sans la clé.
fn call(key: &str, url: &str, args: &[&str], timeout_secs: u32, on_wait: &dyn Fn(Duration)) -> Result<(u16, String), String> {
    if !HOSTS.iter().any(|h| url.starts_with(h)) {
        return Err(format!("Adresse inattendue : {url}"));
    }
    wait_turn(on_wait);
    let timeout = timeout_secs.to_string();
    let mut child = Command::new("/usr/bin/curl")
        .args(["-sS", "--max-time", &timeout, "--config", "-", "-w", "\n%{http_code}"])
        .args(args)
        .arg(url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    // Clé vérifiée (64 caractères hexadécimaux) : rien à échapper dans la configuration
    child
        .stdin
        .take()
        .expect("entrée de curl")
        .write_all(format!("header = \"x-apikey: {key}\"\nuser-agent = \"Octopus\"\n").as_bytes())
        .map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    match split_status(&stdout) {
        Some((code, body)) if code != 0 => Ok((code, body.to_string())),
        _ => Err(format!("VirusTotal injoignable : {}", String::from_utf8_lossy(&out.stderr).trim())),
    }
}

fn get(key: &str, url: &str, on_wait: &dyn Fn(Duration)) -> Result<(u16, Value), String> {
    let (status, body) = call(key, url, &[], 30, on_wait)?;
    if status == 404 {
        return Ok((404, Value::Null));
    }
    if let Some(e) = http_error(status, &body) {
        return Err(e);
    }
    Ok((status, serde_json::from_str(&body).map_err(|e| e.to_string())?))
}

pub fn lookup(sha256: &str) -> Result<Lookup, String> {
    let sha256 = sha256.to_ascii_lowercase();
    if !is_sha256(&sha256) {
        return Err("Empreinte SHA-256 invalide.".into());
    }
    let key = keychain::get().ok_or_else(|| ERR_NO_KEY.to_string())?;
    let (status, json) = get(&key, &format!("{API}/files/{sha256}"), &no_wait)?;
    if status == 404 {
        return Ok(Lookup::Unknown);
    }
    Ok(Lookup::Found { report: Box::new(parse_report(&sha256, &json["data"]["attributes"])) })
}

/// Champ de formulaire de curl : `file=@"chemin"`, guillemets et barres obliques inverses échappés.
fn form_file(path: &str) -> String {
    format!("file=@\"{}\"", path.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Ce que la page reçoit pendant un envoi.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UploadEvent {
    /// Attente imposée par la limite de l'API gratuite, avant la prochaine requête.
    Waiting { seconds: u64 },
    Progress { progress: UploadProgress },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UploadProgress {
    pub percent: u8,
    pub sent: u64,
    pub total: u64,
    /// Octets par seconde (vitesse d'envoi moyenne).
    pub speed: u64,
    /// Secondes restantes, si curl les estime.
    pub eta: Option<u64>,
}

/// « 2929k », « 90.0M », « 1.2G », « 512 » → octets (unités de curl : puissances de 1024).
fn parse_size(s: &str) -> Option<u64> {
    let (number, unit) = match s.char_indices().last()? {
        (i, c) if c.is_ascii_alphabetic() => (&s[..i], c.to_ascii_uppercase()),
        _ => (s, ' '),
    };
    let value: f64 = number.parse().ok()?;
    let factor = match unit {
        ' ' => 1.0,
        'K' => 1024.0,
        'M' => 1024.0 * 1024.0,
        'G' => 1024.0 * 1024.0 * 1024.0,
        'T' => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some((value * factor) as u64)
}

/// « 0:01:05 » → 65 ; « --:--:-- » → None.
fn parse_clock(s: &str) -> Option<u64> {
    let parts: Vec<u64> = s.split(':').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    match parts.as_slice() {
        [h, m, sec] => Some(h * 3600 + m * 60 + sec),
        _ => None,
    }
}

/// Ligne de la jauge de curl :
/// « %Total Total %Recu Recu %Envoyé Envoyé VitesseRéception VitesseEnvoi Total Écoulé Restant Actuelle ».
fn parse_meter(line: &str, total: u64) -> Option<UploadProgress> {
    let t: Vec<&str> = line.split_whitespace().collect();
    if t.len() != 12 || t[0].parse::<u8>().is_err() {
        return None;
    }
    let percent: u8 = t[4].parse().ok()?;
    let sent = parse_size(t[5])?.min(total);
    Some(UploadProgress { percent: percent.min(100), sent, total, speed: parse_size(t[7]).unwrap_or(0), eta: parse_clock(t[10]) })
}

/// Envois en cours, par identifiant donné par la page : de quoi les annuler.
static UPLOADS: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);

fn track(job: &str, pid: Option<u32>) {
    let mut map = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
    let map = map.get_or_insert_with(HashMap::new);
    match pid {
        Some(pid) => map.insert(job.to_string(), pid),
        None => map.remove(job),
    };
}

/// Annule un envoi en cours (arrête son curl).
pub fn cancel(job: &str) {
    let pid = UPLOADS.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|m| m.get(job).copied());
    if let Some(pid) = pid {
        let _ = crate::sys::process::run("/bin/kill", &["-TERM", &pid.to_string()], &[]);
    }
}

/// Envoi avec la jauge de curl (sur sa sortie d'erreur, une ligne par seconde).
fn post_file(key: &str, url: &str, form: &str, total: u64, job: &str, progress: &dyn Fn(UploadEvent)) -> Result<(u16, String), String> {
    if !HOSTS.iter().any(|h| url.starts_with(h)) {
        return Err(format!("Adresse inattendue : {url}"));
    }
    wait_turn(&|d| progress(UploadEvent::Waiting { seconds: d.as_secs_f64().ceil() as u64 }));
    progress(UploadEvent::Progress { progress: UploadProgress { percent: 0, sent: 0, total, speed: 0, eta: None } });
    // Sans -s : curl écrit sa jauge ; -S garde ses messages d'erreur
    let mut child = Command::new("/usr/bin/curl")
        .args(["-S", "--max-time", "3600", "--config", "-", "-w", "\n%{http_code}", "-X", "POST", "-F", form, url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    track(job, Some(child.id()));
    child
        .stdin
        .take()
        .expect("entrée de curl")
        .write_all(format!("header = \"x-apikey: {key}\"\nuser-agent = \"Octopus\"\n").as_bytes())
        .map_err(|e| e.to_string())?;
    let mut stderr = child.stderr.take().expect("erreurs de curl");
    let mut stdout = child.stdout.take().expect("sortie de curl");
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        out
    });
    // La jauge se réécrit sur la même ligne (\r) : chaque morceau entre \r ou \n est une mesure
    let mut last_message = String::new();
    let mut pending = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        let n = stderr.read(&mut buf).unwrap_or(0);
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b == b'\r' || b == b'\n' {
                let line = String::from_utf8_lossy(&pending).trim().to_string();
                pending.clear();
                if let Some(p) = parse_meter(&line, total) {
                    progress(UploadEvent::Progress { progress: p });
                } else if line.starts_with("curl:") {
                    last_message = line;
                }
            } else {
                pending.push(b);
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string());
    track(job, None);
    let stdout = reader.join().unwrap_or_default();
    let status = status?;
    if !status.success() && status.code().is_none() {
        return Err("Envoi annulé.".into());
    }
    match split_status(&stdout) {
        Some((code, body)) if code != 0 => Ok((code, body.to_string())),
        _ => Err(format!("VirusTotal injoignable : {}", last_message.trim_start_matches("curl:").trim())),
    }
}

/// Envoie le fichier ; renvoie l'identifiant de l'analyse à suivre avec `analysis`.
pub fn upload(path: &str, job: &str, progress: &dyn Fn(UploadEvent)) -> Result<String, String> {
    let key = keychain::get().ok_or_else(|| ERR_NO_KEY.to_string())?;
    let file = resolve(path)?;
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > UPLOAD_MAX {
        return Err(ERR_TOO_BIG.into());
    }
    let url = if size > DIRECT_UPLOAD_MAX {
        let (_, json) = get(&key, &format!("{API}/files/upload_url"), &|d| progress(UploadEvent::Waiting { seconds: d.as_secs_f64().ceil() as u64 }))?;
        json["data"].as_str().ok_or("VirusTotal : adresse d'envoi absente")?.to_string()
    } else {
        format!("{API}/files")
    };
    let form = form_file(&file.to_string_lossy());
    let (status, body) = post_file(&key, &url, &form, size, job, progress)?;
    if let Some(e) = http_error(status, &body) {
        return Err(e);
    }
    let json: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    json["data"]["id"].as_str().map(str::to_string).ok_or_else(|| "VirusTotal : réponse inattendue".into())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisState {
    /// « queued », « in-progress » ou « completed ».
    pub status: String,
    pub sha256: Option<String>,
    /// Antivirus qui ont déjà répondu.
    pub done: u32,
    /// Dont détections.
    pub malicious: u32,
}

fn parse_analysis(json: &Value) -> AnalysisState {
    let a = &json["data"]["attributes"];
    let done = a["stats"].as_object().map(|s| s.values().filter_map(Value::as_u64).sum::<u64>() as u32).unwrap_or(0);
    AnalysisState {
        status: a["status"].as_str().unwrap_or("queued").to_string(),
        sha256: json["meta"]["file_info"]["sha256"].as_str().map(str::to_ascii_lowercase),
        done,
        malicious: count(&a["stats"], "malicious"),
    }
}

pub fn analysis(id: &str) -> Result<AnalysisState, String> {
    // Identifiant en base64 (avec « : » possible) : rien qui puisse sortir de l'adresse
    if id.is_empty() || id.len() > 200 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"=_-:".contains(&b)) {
        return Err("Identifiant d'analyse invalide.".into());
    }
    let key = keychain::get().ok_or_else(|| ERR_NO_KEY.to_string())?;
    let (status, json) = get(&key, &format!("{API}/analyses/{id}"), &no_wait)?;
    if status == 404 {
        return Ok(AnalysisState { status: "queued".into(), sha256: None, done: 0, malicious: 0 });
    }
    Ok(parse_analysis(&json))
}

// ---- Quotas du compte ----

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quota {
    pub used: u64,
    pub allowed: u64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quotas {
    pub hourly: Option<Quota>,
    pub daily: Option<Quota>,
    pub monthly: Option<Quota>,
}

fn parse_quotas(json: &Value) -> Quotas {
    let quota = |name: &str| {
        let user = &json["data"][name]["user"];
        Some(Quota { used: user["used"].as_u64()?, allowed: user["allowed"].as_u64()? })
    };
    Quotas { hourly: quota("api_requests_hourly"), daily: quota("api_requests_daily"), monthly: quota("api_requests_monthly") }
}

/// Requêtes utilisées et autorisées (heure, jour, mois). Compte comme une requête.
pub fn quotas() -> Result<Quotas, String> {
    let key = keychain::get().ok_or_else(|| ERR_NO_KEY.to_string())?;
    // Clé vérifiée (64 caractères hexadécimaux) : rien qui puisse sortir de l'adresse
    let (status, json) = get(&key, &format!("{API}/users/{key}/overall_quotas"), &no_wait)?;
    if status == 404 {
        return Err(ERR_BAD_KEY.into());
    }
    Ok(parse_quotas(&json))
}

// ---- Clé API ----

pub fn key_saved() -> bool {
    keychain::get().is_some()
}

pub fn key_set(key: &str) -> Result<(), String> {
    let key = key.trim().to_ascii_lowercase();
    if !is_sha256(&key) {
        return Err(ERR_KEY_FORMAT.into());
    }
    keychain::set(&key)
}

pub fn key_delete() -> Result<(), String> {
    keychain::delete()
}

#[cfg(target_os = "macos")]
mod keychain {
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};

    const SERVICE: &str = "io.github.aervorn.octopus.virustotal";
    const ACCOUNT: &str = "api-key";
    /// errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn get() -> Option<String> {
        get_generic_password(SERVICE, ACCOUNT).ok().and_then(|b| String::from_utf8(b).ok()).filter(|k| super::is_sha256(k))
    }

    pub fn set(key: &str) -> Result<(), String> {
        set_generic_password(SERVICE, ACCOUNT, key.as_bytes()).map_err(|e| e.to_string())
    }

    pub fn delete() -> Result<(), String> {
        match delete_generic_password(SERVICE, ACCOUNT) {
            Err(e) if e.code() != NOT_FOUND => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

/// Hors macOS (tests) : pas de Trousseau.
#[cfg(not(target_os = "macos"))]
mod keychain {
    pub fn get() -> Option<String> {
        None
    }
    pub fn set(_: &str) -> Result<(), String> {
        Err("Trousseau indisponible".into())
    }
    pub fn delete() -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SHA: &str = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";

    #[test]
    fn shasum_output() {
        assert_eq!(parse_shasum(&format!("{}  /tmp/a b.txt\n", SHA.to_uppercase())).as_deref(), Some(SHA));
        assert_eq!(parse_shasum("shasum: /x: No such file"), None);
    }

    #[test]
    fn report_counts_and_sorts_engines() {
        let a = json!({
            "meaningful_name": "eicar.com", "type_description": "Text", "size": 68,
            "last_analysis_date": 1764400000, "times_submitted": 12,
            "last_analysis_stats": { "malicious": 2, "suspicious": 0, "undetected": 1, "harmless": 0, "type-unsupported": 1, "timeout": 1, "failure": 0 },
            "last_analysis_results": {
                "Zeta": { "engine_name": "Zeta", "category": "undetected", "result": null },
                "avast": { "engine_name": "Avast", "category": "malicious", "result": "EICAR Test-NOT virus!!!" },
                "Bkav": { "category": "malicious", "result": "W32.Eicar" },
                "Apex": { "engine_name": "Apex", "category": "type-unsupported", "result": null }
            }
        });
        let r = parse_report(SHA, &a);
        assert_eq!(r.sha256, SHA);
        assert_eq!(r.stats, Stats { malicious: 2, suspicious: 0, undetected: 1, harmless: 0, unsupported: 1, failed: 1 });
        let names: Vec<_> = r.engines.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Avast", "Bkav", "Apex", "Zeta"]);
        assert_eq!(r.engines[0].result.as_deref(), Some("EICAR Test-NOT virus!!!"));
        assert_eq!(r.name.as_deref(), Some("eicar.com"));
    }

    #[test]
    fn empty_report_does_not_panic() {
        let r = parse_report(SHA, &Value::Null);
        assert_eq!(r.stats, Stats::default());
        assert!(r.engines.is_empty());
    }

    #[test]
    fn http_status_from_curl() {
        assert_eq!(split_status("{\"a\":1}\n200"), Some((200, "{\"a\":1}")));
        assert_eq!(split_status("\n404"), Some((404, "")));
        assert_eq!(split_status("pas de code"), None);
    }

    #[test]
    fn http_errors() {
        assert_eq!(http_error(200, ""), None);
        assert_eq!(http_error(401, "").as_deref(), Some(ERR_BAD_KEY));
        assert_eq!(http_error(429, "").as_deref(), Some(ERR_QUOTA));
        assert_eq!(http_error(400, r#"{"error":{"code":"BadRequest","message":"Wrong file"}}"#).as_deref(), Some("VirusTotal : Wrong file"));
        assert_eq!(http_error(500, "oops").as_deref(), Some("VirusTotal : HTTP 500"));
    }

    #[test]
    fn form_field_escapes_quotes() {
        assert_eq!(form_file("/tmp/a \"b\"\\c.dmg"), r#"file=@"/tmp/a \"b\"\\c.dmg""#);
    }

    #[test]
    fn analysis_state() {
        let j = json!({ "data": { "attributes": { "status": "in-progress", "stats": { "malicious": 1, "undetected": 20, "type-unsupported": 2 } } },
                        "meta": { "file_info": { "sha256": SHA.to_uppercase() } } });
        assert_eq!(parse_analysis(&j), AnalysisState { status: "in-progress".into(), sha256: Some(SHA.into()), done: 23, malicious: 1 });
        let queued = parse_analysis(&json!({ "data": { "attributes": { "status": "queued" } } }));
        assert_eq!((queued.done, queued.sha256), (0, None));
    }

    #[test]
    fn curl_meter() {
        let total = 2929 * 1024;
        assert_eq!(parse_meter("  0     0    0     0    0     0      0      0 --:--:-- --:--:-- --:--:--     0", total),
                   Some(UploadProgress { percent: 0, sent: 0, total, speed: 0, eta: None }));
        assert_eq!(parse_meter(" 45  199M    0     0   45 90.0M      0  10.2M  0:00:19  0:00:08  0:00:11 10.5M", 199 * 1024 * 1024),
                   Some(UploadProgress { percent: 45, sent: (90.0 * 1048576.0) as u64, total: 199 * 1024 * 1024, speed: (10.2 * 1048576.0) as u64, eta: Some(11) }));
        assert_eq!(parse_meter("  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current", total), None);
        assert_eq!(parse_meter("curl: (6) Could not resolve host", total), None);
    }

    #[test]
    fn quotas_are_read() {
        let j = json!({ "data": {
            "api_requests_hourly": { "user": { "used": 9, "allowed": 240 } },
            "api_requests_daily": { "user": { "used": 9, "allowed": 500 }, "group": { "used": 0, "allowed": 0 } },
            "api_requests_monthly": { "user": { "used": 13, "allowed": 15500 } }
        } });
        assert_eq!(parse_quotas(&j), Quotas {
            hourly: Some(Quota { used: 9, allowed: 240 }),
            daily: Some(Quota { used: 9, allowed: 500 }),
            monthly: Some(Quota { used: 13, allowed: 15500 }),
        });
        assert_eq!(parse_quotas(&Value::Null).daily, None);
    }

    #[test]
    fn sizes_and_clock() {
        assert_eq!(parse_size("512"), Some(512));
        assert_eq!(parse_size("2929k"), Some(2929 * 1024));
        assert_eq!(parse_size("1.5G"), Some(1610612736));
        assert_eq!(parse_size("--"), None);
        assert_eq!(parse_clock("1:02:03"), Some(3723));
        assert_eq!(parse_clock("--:--:--"), None);
    }

    #[test]
    fn key_format() {
        assert!(key_set("trop-courte").is_err());
        assert!(analysis("../users/me").is_err());
        assert!(lookup("pas-une-empreinte").is_err());
    }

    #[test]
    fn folders_are_refused() {
        assert_eq!(resolve("/tmp").unwrap_err(), ERR_FOLDER);
        assert_eq!(resolve("relatif.txt").unwrap_err(), ERR_MISSING);
    }

    #[test]
    fn calls_only_go_to_virustotal() {
        assert!(call(SHA, "https://example.com/x", &[], 5, &no_wait).is_err());
        assert!(call(SHA, "https://www.virustotal.com.evil.com/x", &[], 5, &no_wait).is_err());
        assert!(HOSTS.iter().any(|h| "https://bigfiles.virustotal.com/_ah/upload/abc".starts_with(h)));
    }
}
