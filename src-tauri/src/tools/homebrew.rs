//! Homebrew (portage de HomebrewStore.swift) : paquets, mises à jour, services, cohérence avec
//! les apps réellement installées, entretien.
//!
//! Les commandes longues (mises à jour, désinstallations…) passent par le terminal intégré.
//! La page n'envoie que des identifiants : ils sont vérifiés dans le dernier état lu.

use crate::sys::process;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind { Formula, Cask }

impl Kind {
    fn flag(self) -> &'static str { if self == Kind::Formula { "--formula" } else { "--cask" } }
    fn prefix(self) -> &'static str { if self == Kind::Formula { "formula" } else { "cask" } }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    /// « formula:wget », « cask:firefox »
    pub id: String,
    pub name: String,
    pub kind: Kind,
    pub version: String,
    pub description: Option<String>,
    pub homepage: Option<String>,
    /// Installé explicitement (sinon : dépendance d'un autre paquet).
    pub on_request: bool,
    pub pinned: bool,
    pub outdated: bool,
    /// L'app se met à jour toute seule (casks) : brew ne la met pas à jour par défaut.
    pub auto_updates: bool,
    pub installed_on: Option<i64>,
    /// Apps installées par le cask (« WhatsApp.app »…).
    pub app_names: Vec<String>,
    /// Emplacement de la première app du cask, si elle est installée.
    pub app_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outdated {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    pub installed: String,
    pub available: String,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub name: String,
    pub status: String,
    pub user: Option<String>,
    pub file: Option<String>,
    pub exit_code: Option<i64>,
}

/// Mise à jour de cask bloquée par une ancienne copie de l'app restée dans le Caskroom.
///
/// Pour mettre à jour un cask, Homebrew met l'ancienne app de côté dans Caskroom/<cask>/<version>/.
/// Si une tentative a été interrompue, une copie y est déjà : Homebrew refuse de l'écraser
/// (« It seems there is already an App at… ») et chaque mise à jour échoue au même endroit.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StuckCask {
    pub cask: String,
    pub app_name: String,
    pub leftover_path: String,
    pub installed_path: String,
}

/// Cask dont l'app installée n'a pas la version notée par Homebrew (mise à jour sans lui).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drift {
    pub id: String,
    pub cask: String,
    pub app_path: String,
    pub recorded: String,
    pub actual: String,
    pub latest: Option<String>,
    pub auto_updates: bool,
    /// L'app est déjà à la dernière version : seul le registre de Homebrew est en retard.
    pub is_current: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub brew_path: Option<String>,
    pub prefix: Option<String>,
    pub packages: Vec<Package>,
    pub outdated: Vec<Outdated>,
    pub services: Vec<Service>,
    pub stuck: Vec<StuckCask>,
    pub drifts: Vec<Drift>,
}

/// Dernier état lu : les actions ne portent que sur ce qu'il contient.
#[derive(Default)]
pub struct BrewCache(pub Mutex<Cache>);

#[derive(Default, Clone)]
pub struct Cache {
    pub status: Status,
    pub duplicates: HashSet<String>,
    pub adoptable: HashMap<String, Adoptable>,
}

// ---- Emplacement et exécution ----

pub fn locate() -> Option<String> {
    ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].into_iter().find(|p| Path::new(p).exists()).map(str::to_string)
}

fn prefix_of(brew: &str) -> String {
    Path::new(brew).parent().and_then(Path::parent).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|| "/opt/homebrew".into())
}

/// brew sans mise à jour automatique ni couleurs, avec un PATH complet.
pub fn run(brew: &str, args: &[&str]) -> std::io::Result<process::Output> {
    let bin = format!("{}/bin:/usr/bin:/bin:/usr/sbin:/sbin", prefix_of(brew));
    process::run(brew, args, &[("HOMEBREW_NO_AUTO_UPDATE", "1"), ("HOMEBREW_NO_ENV_HINTS", "1"), ("HOMEBREW_NO_ASK", "1"), ("HOMEBREW_NO_COLOR", "1"), ("NO_COLOR", "1"), ("PATH", &bin)])
}

/// Les sorties JSON peuvent être précédées d'avertissements : on part du premier « { » ou « [ ».
pub fn json_in(output: &str) -> Option<Value> {
    let start = output.find(['{', '['])?;
    serde_json::from_str(&output[start..]).ok()
}

fn s(v: &Value, key: &str) -> Option<String> { v.get(key).and_then(Value::as_str).map(str::to_string) }
fn b(v: &Value, key: &str) -> Option<bool> { v.get(key).and_then(Value::as_bool) }

// ---- Analyse ----

pub fn parse_packages(json: &Value) -> Vec<Package> {
    let mut result = Vec::new();
    for f in json.get("formulae").and_then(Value::as_array).into_iter().flatten() {
        let installed = f.get("installed").and_then(Value::as_array).and_then(|a| a.last());
        let name = s(f, "name").unwrap_or_else(|| "?".into());
        result.push(Package {
            id: format!("formula:{name}"), name, kind: Kind::Formula,
            version: installed.and_then(|i| s(i, "version")).unwrap_or_else(|| "?".into()),
            description: s(f, "desc"), homepage: s(f, "homepage"),
            on_request: installed.and_then(|i| b(i, "installed_on_request")).unwrap_or(true),
            pinned: b(f, "pinned").unwrap_or(false), outdated: b(f, "outdated").unwrap_or(false), auto_updates: false,
            installed_on: installed.and_then(|i| i.get("time")).and_then(Value::as_f64).map(|t| t as i64),
            app_names: Vec::new(), app_path: None,
        });
    }
    for c in json.get("casks").and_then(Value::as_array).into_iter().flatten() {
        let name = s(c, "token").unwrap_or_else(|| "?".into());
        // artifacts : [{"app": ["WhatsApp.app"]}, {"zap": …}, …]
        let apps: Vec<String> = c.get("artifacts").and_then(Value::as_array).into_iter().flatten()
            .filter_map(|a| a.get("app").and_then(Value::as_array))
            .flatten().filter_map(Value::as_str).map(str::to_string).collect();
        result.push(Package {
            id: format!("cask:{name}"), name, kind: Kind::Cask,
            version: s(c, "installed").or_else(|| s(c, "version")).unwrap_or_else(|| "?".into()),
            description: s(c, "desc").or_else(|| c.get("name").and_then(Value::as_array).and_then(|a| a.first()).and_then(Value::as_str).map(str::to_string)),
            homepage: s(c, "homepage"), on_request: true, pinned: false,
            outdated: b(c, "outdated").unwrap_or(false), auto_updates: b(c, "auto_updates").unwrap_or(false),
            installed_on: c.get("installed_time").and_then(Value::as_f64).map(|t| t as i64),
            app_path: apps.iter().find_map(|a| installed_app_path(a)),
            app_names: apps,
        });
    }
    result.sort_by_key(|p| p.name.to_lowercase());
    result
}

pub fn parse_outdated(json: &Value) -> Vec<Outdated> {
    let versions = |v: Option<&Value>| match v {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
        Some(Value::String(t)) => t.clone(),
        _ => "?".into(),
    };
    let mut result = Vec::new();
    for (key, kind) in [("formulae", Kind::Formula), ("casks", Kind::Cask)] {
        for item in json.get(key).and_then(Value::as_array).into_iter().flatten() {
            let name = s(item, "name").unwrap_or_else(|| "?".into());
            result.push(Outdated {
                id: format!("{}:{name}", kind.prefix()), name, kind,
                installed: versions(item.get("installed_versions")),
                available: s(item, "current_version").unwrap_or_else(|| "?".into()),
                pinned: b(item, "pinned").unwrap_or(false),
            });
        }
    }
    result
}

pub fn parse_services(json: &Value) -> Vec<Service> {
    json.as_array().into_iter().flatten().map(|i| Service {
        name: s(i, "name").unwrap_or_else(|| "?".into()),
        status: s(i, "status").unwrap_or_else(|| "none".into()),
        user: s(i, "user"), file: s(i, "file"),
        exit_code: i.get("exit_code").and_then(Value::as_i64),
    }).collect()
}

/// « This operation would free approximately 1.2GB of disk space. » → « 1.2GB »
pub fn parse_cleanup(output: &str) -> Option<String> {
    let line = output.lines().find(|l| l.contains("would free approximately"))?;
    Some(line.split("approximately ").nth(1)?.replace(" of disk space.", "").trim().to_string())
}

/// « ==> Would autoremove 3 unneeded formulae: » puis un nom par ligne.
pub fn parse_autoremove(output: &str) -> Vec<String> {
    let lines: Vec<&str> = output.lines().collect();
    let Some(start) = lines.iter().position(|l| l.contains("Would autoremove")) else { return Vec::new() };
    lines[start + 1..].iter().map(|l| l.trim()).filter(|l| !l.is_empty() && !l.starts_with("==>")).map(str::to_string).collect()
}

// ---- Apps installées ----

#[derive(Debug, Clone, PartialEq)]
pub struct AppBundle {
    pub path: String,
    pub bundle_id: Option<String>,
    pub short_version: Option<String>,
    pub build_version: Option<String>,
    pub from_app_store: bool,
}

impl AppBundle {
    pub fn read(path: &str) -> Option<AppBundle> {
        let info = plist::Value::from_file(Path::new(path).join("Contents/Info.plist")).ok()?;
        let d = info.as_dictionary()?;
        let get = |k: &str| d.get(k).and_then(|v| v.as_string()).map(|v| v.trim().to_string());
        Some(AppBundle {
            path: path.into(), bundle_id: get("CFBundleIdentifier"),
            short_version: get("CFBundleShortVersionString"), build_version: get("CFBundleVersion"),
            from_app_store: Path::new(path).join("Contents/_MASReceipt").exists(),
        })
    }
    pub fn name(&self) -> String { Path::new(&self.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() }
    pub fn display_version(&self) -> String { self.short_version.clone().or(self.build_version.clone()).unwrap_or_else(|| "?".into()) }
    /// Vrai si l'une des versions de l'app correspond à la version d'un cask.
    pub fn matches(&self, cask_version: &str) -> bool {
        [&self.short_version, &self.build_version].into_iter().flatten().any(|v| same_version(v, cask_version))
    }
}

fn roots() -> Vec<String> {
    vec!["/Applications".into(), format!("{}/Applications", std::env::var("HOME").unwrap_or_default())]
}

/// Emplacement réel d'une app de cask (« WhatsApp.app »), dans /Applications ou ~/Applications.
pub fn installed_app_path(app_name: &str) -> Option<String> {
    let file = Path::new(app_name).file_name()?.to_string_lossy().into_owned();
    roots().into_iter().map(|r| format!("{r}/{file}")).find(|p| Path::new(p).exists())
}

/// Apps de /Applications et ~/Applications, plus un niveau de sous-dossier. Les liens
/// symboliques sont ignorés : ils pointent vers une app déjà comptée ailleurs.
pub fn scan_installed() -> Vec<AppBundle> {
    fn scan(dir: &Path, depth: u8, out: &mut Vec<AppBundle>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') || kind.is_symlink() { continue; }
            let path = entry.path();
            if name.ends_with(".app") {
                if let Some(b) = AppBundle::read(&path.to_string_lossy()) { out.push(b); }
            } else if depth == 0 && kind.is_dir() {
                scan(&path, 1, out);
            }
        }
    }
    let mut out = Vec::new();
    for r in roots() { scan(Path::new(&r), 0, &mut out); }
    out
}

// ---- Versions ----

/// « v1.2.0 (45) » → [1, 2, 0, 45] ; zéros finaux retirés pour que « 2.0 » vaille « 2 ».
fn numbers(version: &str) -> Vec<u64> {
    let mut parts: Vec<u64> = version.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).filter_map(|p| p.parse().ok()).collect();
    while parts.len() > 1 && parts.last() == Some(&0) { parts.pop(); }
    parts
}

fn prefix_match(a: &[u64], b: &[u64]) -> bool {
    a.len().min(b.len()) >= 3 && (a.starts_with(b) || b.starts_with(a))
}

/// Version d'app et version de cask, qui ne s'écrivent pas toujours pareil
/// (« 1.2.3,4567 » côté cask, « 1.2.3 » et « 4567 » côté app, « v2.0 », « 2.0.0 »…).
pub fn same_version(app_version: &str, cask_version: &str) -> bool {
    let app = numbers(app_version);
    std::iter::once(cask_version).chain(cask_version.split(',')).any(|candidate| {
        let cask = numbers(candidate);
        if app.is_empty() || cask.is_empty() { return app_version == candidate; }
        // « 2.25.20 » contre « 2.25.20.80 » : au moins trois numéros concordants
        app == cask || prefix_match(&app, &cask)
    })
}

/// L'app est plus récente que le cask (bêta, version installée à la main…).
pub fn is_newer(app_version: &str, cask_version: &str) -> bool {
    let app = numbers(app_version);
    let cask = numbers(cask_version.split(',').next().unwrap_or(cask_version));
    !app.is_empty() && !cask.is_empty() && app > cask && !prefix_match(&app, &cask)
}

// ---- Lecture complète ----

fn find_stuck(prefix: &str, packages: &[Package]) -> Vec<StuckCask> {
    let mut stuck = Vec::new();
    for p in packages.iter().filter(|p| p.kind == Kind::Cask) {
        for app in &p.app_names {
            let leftover = format!("{prefix}/Caskroom/{}/{}/{app}", p.name, p.version);
            let installed = format!("/Applications/{app}");
            let real = std::fs::symlink_metadata(&leftover).map(|m| m.is_dir()).unwrap_or(false);
            if real && Path::new(&installed).exists() {
                stuck.push(StuckCask { cask: p.name.clone(), app_name: app.clone(), leftover_path: leftover, installed_path: installed });
            }
        }
    }
    stuck
}

/// Date à laquelle Homebrew a installé un cask : celle du dossier horodaté qu'il crée alors dans
/// Caskroom/<cask>/.metadata/<version>/. Le « installed_time » de brew n'est pas utilisé : il
/// peut être décalé du fuseau horaire (une heure de moins à Paris en hiver).
fn cask_installed_at(prefix: &str, cask: &str, version: &str) -> Option<i64> {
    use std::os::unix::fs::MetadataExt;
    let metadata = format!("{prefix}/Caskroom/{cask}/.metadata/{version}");
    std::fs::read_dir(metadata).ok()?.flatten()
        .filter_map(|e| e.metadata().ok()).filter(|m| m.is_dir()).map(|m| m.mtime()).max()
}

/// Vrai si l'app n'a pas été remplacée depuis son installation par Homebrew. La date de changement
/// d'état (ctime) d'Info.plist est celle de sa copie sur le disque, pas celle de sa compilation.
/// Dix minutes de marge entre la copie et la fin de l'installation.
fn untouched_since(app_path: &str, installed: Option<i64>) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Some(installed) = installed else { return false };
    std::fs::metadata(Path::new(app_path).join("Contents/Info.plist")).is_ok_and(|m| m.ctime() <= installed + 600)
}

fn compute_drifts(prefix: &str, packages: &[Package], outdated: &[Outdated]) -> Vec<Drift> {
    packages.iter().filter(|p| p.kind == Kind::Cask && p.version != "latest").filter_map(|p| {
        let path = p.app_path.clone()?;
        let bundle = AppBundle::read(&path)?;
        // Certains casks installent une app dont le numéro n'est pas le leur (installateur…) :
        // si personne n'y a touché depuis, Homebrew n'est pas en retard
        if bundle.matches(&p.version) || untouched_since(&path, cask_installed_at(prefix, &p.name, &p.version)) { return None; }
        let latest = outdated.iter().find(|o| o.id == p.id).map(|o| o.available.clone());
        Some(Drift {
            id: p.id.clone(), cask: p.name.clone(), app_path: path, recorded: p.version.clone(), actual: bundle.display_version(),
            is_current: latest.as_deref().is_some_and(|l| bundle.matches(l)), latest, auto_updates: p.auto_updates,
        })
    }).collect()
}

pub fn status() -> Result<Status, String> {
    let Some(brew) = locate() else { return Ok(Status::default()) };
    let (b1, b2, b3) = (brew.clone(), brew.clone(), brew.clone());
    let info = std::thread::spawn(move || run(&b1, &["info", "--json=v2", "--installed"]).ok());
    let outdated = std::thread::spawn(move || run(&b2, &["outdated", "--json=v2"]).ok());
    let services = std::thread::spawn(move || run(&b3, &["services", "list", "--json"]).ok());
    let parse = |h: std::thread::JoinHandle<Option<process::Output>>| h.join().ok().flatten().and_then(|o| json_in(&o.stdout));
    // Paquets et mises à jour sont indispensables : sinon la page afficherait « Tout est à jour »
    let require = |h: std::thread::JoinHandle<Option<process::Output>>, name: &str| {
        let out = h.join().ok().flatten().ok_or_else(|| format!("{name} : brew n'a pas pu être lancé."))?;
        json_in(&out.stdout).ok_or_else(|| format!("{name} : {}", out.combined.trim().lines().last().unwrap_or("réponse illisible")))
    };
    let packages = parse_packages(&require(info, "brew info")?);
    let outdated = parse_outdated(&require(outdated, "brew outdated")?);
    let services = parse(services).map(|j| parse_services(&j)).unwrap_or_default();
    let prefix = prefix_of(&brew);
    Ok(Status {
        stuck: find_stuck(&prefix, &packages),
        drifts: compute_drifts(&prefix, &packages, &outdated),
        brew_path: Some(brew), prefix: Some(prefix), packages, outdated, services,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Maintenance {
    /// « 1.2GB », ou `null` si rien à libérer.
    pub cleanup: Option<String>,
    pub autoremove: Vec<String>,
}

pub fn maintenance(brew: &str) -> Maintenance {
    let (b1, b2) = (brew.to_string(), brew.to_string());
    let cleanup = std::thread::spawn(move || run(&b1, &["cleanup", "-n"]).map(|o| o.combined).unwrap_or_default());
    let autoremove = std::thread::spawn(move || run(&b2, &["autoremove", "-n"]).map(|o| o.combined).unwrap_or_default());
    Maintenance {
        cleanup: parse_cleanup(&cleanup.join().unwrap_or_default()),
        autoremove: parse_autoremove(&autoremove.join().unwrap_or_default()),
    }
}

/// Paquets installés qui dépendent de chaque formule (`brew uses --installed`).
pub fn dependents(brew: &str, formulae: &[String]) -> HashMap<String, Vec<String>> {
    formulae.iter().filter_map(|name| {
        let out = run(brew, &["uses", "--installed", name]).map(|o| o.stdout).unwrap_or_default();
        let users: Vec<String> = out.lines().map(str::trim)
            .filter(|l| !l.is_empty() && !l.contains(' ') && !l.starts_with("==>") && !l.ends_with(':')).map(str::to_string).collect();
        (!users.is_empty()).then(|| (name.clone(), users))
    }).collect()
}

// ---- Cohérence ----

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adoptable {
    pub path: String,
    pub name: String,
    pub version: String,
    pub cask: String,
    pub cask_version: String,
    /// Même version que le cask : Homebrew peut l'adopter sans rien retélécharger.
    pub version_matches: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Copy {
    pub path: String,
    pub version: String,
    /// Cask qui gère cette copie, s'il y en a un.
    pub cask: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicate {
    pub bundle_id: String,
    pub name: String,
    pub copies: Vec<Copy>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Coherence {
    pub adoptable: Vec<Adoptable>,
    pub duplicates: Vec<Duplicate>,
    /// Le catalogue des casks (cache de l'API Homebrew) n'a pas pu être lu.
    pub catalog_missing: bool,
}

/// Fichier JWS signé : le contenu utile est une chaîne JSON dans « payload ».
fn jws_payload(path: &Path) -> Option<Value> {
    let root: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    serde_json::from_str(root.get("payload")?.as_str()?).ok()
}

/// Cask du catalogue qui installe une app donnée.
#[derive(Debug, Clone)]
pub struct CaskEntry {
    pub token: String,
    pub version: String,
    /// Identifiants cités par le cask (uninstall, zap) : « org.herf.flux »…
    pub ids: Vec<String>,
}

/// Identifiants au format DNS inversé trouvés dans les artefacts d'un cask, quelle que soit leur
/// forme (valeur de « quit », nom de fichier dans un chemin de « zap »…). Ceux d'Apple sont ignorés.
fn collect_ids(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::String(text) => {
            for part in text.split('/') {
                let lower = part.to_lowercase();
                let mut pieces: Vec<&str> = lower.split('.').collect();
                // Préfixes de conteneurs partagés : « group.… » ou identifiant d'équipe (10 caractères)
                if pieces.len() > 3 && (pieces[0] == "group" || (pieces[0].len() == 10 && pieces[0].chars().any(|c| c.is_ascii_digit()))) {
                    pieces.remove(0);
                }
                let reverse_dns = pieces.len() >= 3
                    && ["com", "org", "net", "io", "app", "dev", "me", "co", "de", "fr", "uk", "ru", "ch", "se", "jp", "cn", "ai", "sh", "xyz", "eu", "info"].contains(&pieces[0]);
                if reverse_dns && pieces[1] != "apple" { out.push(pieces.join(".")); }
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect_ids(v, out)),
        Value::Object(map) => map.values().for_each(|v| collect_ids(v, out)),
        _ => {}
    }
}

/// Éditeur d'un identifiant : « org.herf », ou « io.github.pseudo » pour les hébergeurs de code.
fn vendor(id: &str) -> String {
    let parts: Vec<&str> = id.split('.').collect();
    let len = if parts.len() > 2 && ["github", "gitlab"].contains(&parts[1]) { 3 } else { 2 };
    parts.into_iter().take(len).collect::<Vec<_>>().join(".")
}

/// Faux si le cask cite des identifiants et qu'aucun n'est du même éditeur que l'app : deux apps
/// différentes portent le même nom (« Flux.app » : f.lux, ou une autre app Flux).
pub fn same_publisher(bundle_id: Option<&str>, cask_ids: &[String]) -> bool {
    let Some(id) = bundle_id else { return true };
    let own = vendor(&id.to_lowercase());
    cask_ids.is_empty() || cask_ids.iter().any(|c| vendor(c) == own)
}

/// Nom de l'app (« Firefox.app ») → casks qui l'installent.
///
/// Deux formats selon la version de Homebrew : api/internal/packages.<système>.jws.json (casks
/// rangés par nom, apps dans « raw_artifacts ») ou api/cask.jws.json (liste, apps dans « artifacts »).
pub fn load_catalog(cache_dir: &Path) -> Option<HashMap<String, Vec<CaskEntry>>> {
    let api = cache_dir.join("api");
    let mut catalog: HashMap<String, Vec<CaskEntry>> = HashMap::new();
    let mut add = |token: &str, cask: &Value, apps: Vec<String>| {
        let version = s(cask, "version").unwrap_or_else(|| "?".into());
        let mut ids = Vec::new();
        for key in ["raw_artifacts", "artifacts"] {
            if let Some(artifacts) = cask.get(key) { collect_ids(artifacts, &mut ids); }
        }
        for app in apps {
            let file = Path::new(&app).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(app);
            catalog.entry(file).or_default().push(CaskEntry { token: token.to_string(), version: version.clone(), ids: ids.clone() });
        }
    };
    let latest = std::fs::read_dir(api.join("internal")).into_iter().flatten().flatten()
        .filter(|e| { let n = e.file_name().to_string_lossy().into_owned(); n.starts_with("packages.") && n.ends_with(".jws.json") })
        .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok());
    if let Some(casks) = latest.and_then(|f| jws_payload(&f.path())).and_then(|p| p.get("casks").cloned()).and_then(|c| c.as_object().cloned()) {
        for (token, cask) in &casks {
            let apps = cask.get("raw_artifacts").and_then(Value::as_array).into_iter().flatten()
                .filter_map(Value::as_array)
                .filter(|a| a.first().and_then(Value::as_str) == Some(":app") && a.len() > 1)
                .flat_map(|a| a[1].as_array().cloned().unwrap_or_default())
                .filter_map(|v| v.as_str().map(str::to_string)).collect();
            add(token, cask, apps);
        }
        return Some(catalog);
    }
    let list = jws_payload(&api.join("cask.jws.json"))?;
    for cask in list.as_array()? {
        let Some(token) = s(cask, "token") else { continue };
        let apps = cask.get("artifacts").and_then(Value::as_array).into_iter().flatten()
            .filter_map(|a| a.get("app").and_then(Value::as_array)).flatten()
            .filter_map(|v| v.as_str().map(str::to_string)).collect();
        add(&token, cask, apps);
    }
    Some(catalog)
}

pub fn cache_dir() -> PathBuf {
    std::env::var("HOMEBREW_CACHE").map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/Caches/Homebrew"))
}

pub fn coherence(packages: &[Package]) -> Coherence {
    // Emplacement de chaque app gérée par un cask → nom du cask
    let mut managed_paths: HashMap<String, String> = HashMap::new();
    let mut managed_names: HashSet<String> = HashSet::new();
    for p in packages.iter().filter(|p| p.kind == Kind::Cask) {
        for app in &p.app_names {
            managed_names.insert(Path::new(app).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
            if let Some(path) = installed_app_path(app) { managed_paths.insert(path, p.name.clone()); }
        }
    }
    let apps = scan_installed();
    let catalog = load_catalog(&cache_dir());

    // Doublons : même identifiant de bundle à plusieurs endroits
    let mut groups: HashMap<String, Vec<&AppBundle>> = HashMap::new();
    for a in &apps { if let Some(id) = &a.bundle_id { groups.entry(id.clone()).or_default().push(a); } }
    let mut duplicates: Vec<Duplicate> = groups.into_iter().filter(|(_, c)| c.len() > 1).map(|(id, copies)| {
        let mut copies: Vec<Copy> = copies.iter().map(|a| Copy { path: a.path.clone(), version: a.display_version(), cask: managed_paths.get(&a.path).cloned() }).collect();
        copies.sort_by(|a, b| a.path.cmp(&b.path));
        Duplicate { name: copies.first().map(|c| Path::new(&c.path).file_name().unwrap_or_default().to_string_lossy().into_owned()).unwrap_or_default(), bundle_id: id, copies }
    }).collect();
    duplicates.sort_by_key(|d| d.name.to_lowercase());

    // Apps installées à la main qu'un cask pourrait gérer, sauf Mac App Store et Apple
    let mut adoptable: Vec<Adoptable> = apps.iter().filter_map(|app| {
        let catalog = catalog.as_ref()?;
        let name = app.name();
        if managed_names.contains(&name) || managed_paths.contains_key(&app.path) || app.from_app_store
            || app.bundle_id.as_deref().unwrap_or("").starts_with("com.apple.") { return None; }
        // Un cask d'un autre éditeur est écarté, sauf si la version est exactement la sienne
        let entries: Vec<&CaskEntry> = catalog.get(&name)?.iter()
            .filter(|e| app.matches(&e.version) || same_publisher(app.bundle_id.as_deref(), &e.ids)).collect();
        // Plusieurs casks pour la même app (firefox, firefox@beta…) : celui dont la version
        // correspond, sinon la variante principale (sans « @ »)
        let entry = entries.iter().find(|e| app.matches(&e.version))
            .or_else(|| entries.iter().find(|e| !e.token.contains('@'))).or_else(|| entries.first())?;
        let (token, version) = (entry.token.clone(), entry.version.clone());
        let matches = app.matches(&version);
        // Plus récente que le cask (bêta…) : la remplacer reviendrait à revenir en arrière
        if !matches && is_newer(&app.display_version(), &version) { return None; }
        Some(Adoptable { path: app.path.clone(), name, version: app.display_version(), cask: token, cask_version: version, version_matches: matches })
    }).collect();
    adoptable.sort_by_key(|a| a.name.to_lowercase());
    Coherence { catalog_missing: catalog.is_none(), adoptable, duplicates }
}

// ---- Fiche détaillée (brew info --json) ----

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    pub id: String,
    pub name: String,
    /// Nom lisible (casks : « Firefox »).
    pub title: Option<String>,
    pub description: Option<String>,
    pub homepage: Option<String>,
    pub license: Option<String>,
    pub tap: Option<String>,
    /// Dernière version connue de Homebrew.
    pub latest: Option<String>,
    pub installed: Vec<String>,
    pub dependencies: Vec<String>,
    pub build_dependencies: Vec<String>,
    /// Paquets installés qui en ont besoin (formules).
    pub used_by: Vec<String>,
    pub conflicts: Vec<String>,
    pub apps: Vec<String>,
    pub caveats: Option<String>,
    pub deprecated: Option<String>,
    pub auto_updates: bool,
    pub pinned: bool,
    pub outdated: bool,
    /// Taille sur le disque (Cellar, ou app du cask), en octets.
    pub size: Option<u64>,
    /// Dossier installé (Cellar/<formule> ou app du cask).
    pub location: Option<String>,
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Taille d'un dossier avec `du -sk` (rapide, et compte les liens physiques une fois).
fn disk_size(path: &str) -> Option<u64> {
    let out = process::run("/usr/bin/du", &["-sk", path], &[]).ok()?;
    out.stdout.split_whitespace().next()?.parse::<u64>().ok().map(|k| k * 1024)
}

pub fn parse_details(json: &Value, package: &Package, prefix: &str) -> Details {
    let mut d = Details { id: package.id.clone(), name: package.name.clone(), pinned: package.pinned, outdated: package.outdated,
                          auto_updates: package.auto_updates, ..Details::default() };
    if package.kind == Kind::Formula {
        let Some(f) = json.get("formulae").and_then(Value::as_array).and_then(|a| a.first()) else { return d };
        d.description = s(f, "desc");
        d.homepage = s(f, "homepage");
        d.license = s(f, "license");
        d.tap = s(f, "tap");
        d.latest = f.get("versions").and_then(|v| s(v, "stable"));
        d.installed = f.get("installed").and_then(Value::as_array).into_iter().flatten().filter_map(|i| s(i, "version")).collect();
        d.dependencies = strings(f.get("dependencies"));
        d.build_dependencies = strings(f.get("build_dependencies"));
        d.conflicts = strings(f.get("conflicts_with"));
        d.caveats = s(f, "caveats").filter(|c| !c.trim().is_empty());
        d.deprecated = b(f, "deprecated").filter(|x| *x).map(|_| s(f, "deprecation_reason").unwrap_or_default());
        let cellar = format!("{prefix}/Cellar/{}", package.name);
        if Path::new(&cellar).exists() { d.size = disk_size(&cellar); d.location = Some(cellar); }
    } else {
        let Some(c) = json.get("casks").and_then(Value::as_array).and_then(|a| a.first()) else { return d };
        d.title = c.get("name").and_then(Value::as_array).and_then(|a| a.first()).and_then(Value::as_str).map(str::to_string);
        d.description = s(c, "desc");
        d.homepage = s(c, "homepage");
        d.tap = s(c, "tap");
        d.latest = s(c, "version");
        d.installed = s(c, "installed").into_iter().collect();
        d.apps = package.app_names.clone();
        d.caveats = s(c, "caveats").filter(|x| !x.trim().is_empty());
        d.deprecated = b(c, "deprecated").filter(|x| *x).map(|_| s(c, "deprecation_reason").unwrap_or_default());
        d.dependencies = c.get("depends_on").and_then(|v| v.get("formula")).map(|v| strings(Some(v))).unwrap_or_default();
        d.conflicts = c.get("conflicts_with").and_then(|v| v.get("cask")).map(|v| strings(Some(v))).unwrap_or_default();
        if let Some(app) = &package.app_path { d.size = disk_size(app); d.location = Some(app.clone()); }
    }
    d
}

pub fn details(brew: &str, package: &Package) -> Result<Details, String> {
    let flag = if package.kind == Kind::Cask { "--cask" } else { "--formula" };
    let out = run(brew, &["info", "--json=v2", flag, &package.name]).map_err(|e| e.to_string())?;
    let json = json_in(&out.stdout).ok_or_else(|| out.combined.trim().lines().last().unwrap_or("brew info").to_string())?;
    let mut d = parse_details(&json, package, &prefix_of(brew));
    if package.kind == Kind::Formula {
        d.used_by = dependents(brew, &[package.name.clone()]).remove(&package.name).unwrap_or_default();
    }
    Ok(d)
}

// ---- Commandes du terminal intégré ----

pub const INSTALL_COMMAND: &str = r#"/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)""#;

/// Ligne pour le terminal intégré. HOMEBREW_NO_ASK : depuis Homebrew 6, `brew install` et
/// `brew upgrade` demandent « [y/n] » quand des dépendances suivent ; Octopus a déjà fait
/// confirmer l'action (variable ignorée par les versions plus anciennes).
pub fn command(brew: &str, args: &[&str]) -> String {
    let mut all = vec![brew.to_string()];
    all.extend(args.iter().map(|a| a.to_string()));
    format!("HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_ASK=1 {}", process::shell_join(&all))
}

/// `brew upgrade` des paquets choisis, formules puis casks.
pub fn upgrade_command(brew: &str, items: &[&Outdated]) -> String {
    let mut parts = Vec::new();
    for kind in [Kind::Formula, Kind::Cask] {
        let names: Vec<&str> = items.iter().filter(|o| o.kind == kind).map(|o| o.name.as_str()).collect();
        if !names.is_empty() {
            let mut args = vec!["upgrade", kind.flag()];
            args.extend(names);
            parts.push(command(brew, &args));
        }
    }
    parts.join(" && ")
}

/// `brew uninstall` (avec --zap et --ignore-dependencies si demandés), puis `brew autoremove`.
pub fn uninstall_command(brew: &str, targets: &[&Package], zap: bool, ignore_dependencies: bool) -> String {
    let mut parts = Vec::new();
    let formulae: Vec<&str> = targets.iter().filter(|p| p.kind == Kind::Formula).map(|p| p.name.as_str()).collect();
    let casks: Vec<&str> = targets.iter().filter(|p| p.kind == Kind::Cask).map(|p| p.name.as_str()).collect();
    if !formulae.is_empty() {
        let mut args = vec!["uninstall", "--formula"];
        if ignore_dependencies { args.push("--ignore-dependencies"); }
        args.extend(formulae);
        parts.push(command(brew, &args));
    }
    if !casks.is_empty() {
        let mut args = vec!["uninstall", "--cask"];
        if zap { args.push("--zap"); }
        args.extend(casks);
        parts.push(command(brew, &args));
    }
    parts.push(command(brew, &["autoremove"]));
    parts.join(" && ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert!(same_version("1.2.3", "1.2.3,4567"));
        assert!(same_version("4567", "1.2.3,4567"));
        assert!(same_version("2.0", "2"));
        assert!(same_version("2.25.20", "2.25.20.80"));
        assert!(!same_version("2.24", "2.25"));
        assert!(is_newer("3.0", "2.9.1") && !is_newer("2.9.1", "3.0") && !is_newer("2.25.20.80", "2.25.20"));
    }

    #[test]
    fn json_outputs() {
        let info = json_in(r#"Warning: bla
{"formulae":[{"name":"wget","desc":"Getter","pinned":false,"outdated":true,"installed":[{"version":"1.24","installed_on_request":true,"time":1700000000}]}],
 "casks":[{"token":"firefox","installed":"120.0","auto_updates":true,"name":["Firefox"],"artifacts":[{"app":["Firefox.app"]},{"zap":[]}]}]}"#).unwrap();
        let p = parse_packages(&info);
        assert_eq!(p.len(), 2);
        assert_eq!((p[0].id.as_str(), p[0].description.as_deref(), p[0].auto_updates), ("cask:firefox", Some("Firefox"), true));
        assert_eq!(p[0].app_names, ["Firefox.app"]);
        assert_eq!((p[1].version.as_str(), p[1].installed_on), ("1.24", Some(1700000000)));
        let out = parse_outdated(&json_in(r#"{"formulae":[{"name":"wget","installed_versions":["1.24"],"current_version":"1.25","pinned":true}],"casks":[{"name":"firefox","installed_versions":"120.0","current_version":"121.0"}]}"#).unwrap());
        assert_eq!((out[0].id.as_str(), out[0].pinned, out[1].installed.as_str()), ("formula:wget", true, "120.0"));
        let sv = parse_services(&json_in(r#"[{"name":"postgresql@16","status":"started","user":"yohan","exit_code":null}]"#).unwrap());
        assert_eq!((sv[0].status.as_str(), sv[0].exit_code), ("started", None));
        assert_eq!(parse_cleanup("Would remove: x\n==> This operation would free approximately 1.2GB of disk space.\n").as_deref(), Some("1.2GB"));
        assert_eq!(parse_autoremove("==> Would autoremove 2 unneeded formulae:\nlibfoo\nlibbar\n"), ["libfoo", "libbar"]);
    }

    #[test]
    fn details_are_read() {
        let p = Package { id: "formula:wget".into(), name: "wget".into(), kind: Kind::Formula, version: "1.24".into(), description: None, homepage: None,
                          on_request: true, pinned: true, outdated: false, auto_updates: false, installed_on: None, app_names: vec![], app_path: None };
        let json = json_in(r#"{"formulae":[{"name":"wget","desc":"Internet file retriever","homepage":"https://www.gnu.org/software/wget/","license":"GPL-3.0-or-later",
            "tap":"homebrew/core","versions":{"stable":"1.25.0"},"installed":[{"version":"1.24.5"}],"dependencies":["libidn2","openssl@3"],
            "build_dependencies":["pkgconf"],"conflicts_with":[],"caveats":null,"deprecated":false}],"casks":[]}"#).unwrap();
        let d = parse_details(&json, &p, "/nonexistent");
        assert_eq!((d.latest.as_deref(), d.installed.clone(), d.dependencies.len(), d.pinned), (Some("1.25.0"), vec!["1.24.5".to_string()], 2, true));
        assert_eq!((d.license.as_deref(), d.caveats, d.deprecated), (Some("GPL-3.0-or-later"), None, None));
    }

    #[test]
    fn publishers() {
        let mut ids = Vec::new();
        collect_ids(&json_in(r#"[[":uninstall",[],{":quit":"org.herf.Flux"}],{"zap":[{"trash":["~/Library/Application Support/com.apple.sharedfilelist/x.sfl*","~/Library/Preferences/org.herf.Flux.plist","~/Library/Containers/com.justgetflux.flux"]}]}]"#).unwrap(), &mut ids);
        assert_eq!(ids, ["org.herf.flux", "org.herf.flux.plist", "com.justgetflux.flux"]);
        assert!(same_publisher(Some("org.herf.Flux"), &ids));
        assert!(!same_publisher(Some("io.github.aervorn.flux"), &ids));
        assert!(same_publisher(Some("io.github.aervorn.flux"), &[]));
        assert!(!same_publisher(Some("io.github.aervorn.flux"), &["io.github.autre.flux".to_string()]));
    }

    #[test]
    fn commands() {
        let o = |name: &str, kind| Outdated { id: String::new(), name: name.into(), kind, installed: String::new(), available: String::new(), pinned: false };
        let (a, b) = (o("wget", Kind::Formula), o("firefox", Kind::Cask));
        assert_eq!(upgrade_command("/opt/homebrew/bin/brew", &[&a, &b]),
            "HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_ASK=1 /opt/homebrew/bin/brew upgrade --formula wget && HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_ASK=1 /opt/homebrew/bin/brew upgrade --cask firefox");
    }
}
