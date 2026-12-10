//! Commandes Tauri des outils natifs. Les opérations lentes passent par un fil séparé.

use super::{default_apps, homebrew, hosts, inspector, launch_items, login_items, netinfo, network, ports, security, snapshots, ssh, toolchains, tweaks, virustotal, Text};
use crate::sys::icons::{self, IconCache};
use std::collections::HashMap;
use crate::sys::pty::{self, PtyEvent};
use serde::Serialize;
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Dernière liste de mises à jour : seules ces étiquettes peuvent être installées.
#[derive(Default)]
pub struct UpdatesCache(Mutex<Vec<String>>);

// ---- Sécurité ----

#[tauri::command]
pub async fn security_checks() -> Result<Vec<security::Check>, String> {
    blocking(|| Ok(security::check_all())).await
}

#[derive(Serialize)]
pub struct Scans {
    level: security::Level,
    summary: Vec<Text>,
}

#[tauri::command]
pub async fn security_remediator_scans() -> Result<Scans, String> {
    blocking(|| { let (level, summary) = security::read_remediator_scans(); Ok(Scans { level, summary }) }).await
}

/// Interroge le serveur de mises à jour d'Apple (souvent 10 à 60 secondes).
#[tauri::command]
pub async fn security_list_updates(cache: State<'_, UpdatesCache>) -> Result<Vec<security::PendingUpdate>, String> {
    let updates = blocking(security::list_updates).await?;
    *cache.0.lock().map_err(|e| e.to_string())? = updates.iter().map(|u| u.label.clone()).collect();
    Ok(updates)
}

/// Commandes sudo de la vue Sécurité, dans le terminal intégré (Touch ID y fonctionne).
#[tauri::command]
pub fn security_run(
    app: AppHandle,
    cache: State<'_, UpdatesCache>,
    action: String,
    label: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    let command = match action.as_str() {
        "xprotectCheck" => "sudo /usr/bin/xprotect check".to_string(),
        "xprotectUpdate" => "sudo /usr/bin/xprotect update".to_string(),
        "install" => {
            let label = label.ok_or("Mise à jour manquante.")?;
            if !cache.0.lock().map_err(|e| e.to_string())?.contains(&label) {
                return Err("Mise à jour inconnue : relance la recherche.".into());
            }
            format!("sudo /usr/sbin/softwareupdate --install --include-config-data {}", crate::sys::process::shell_quote(&label))
        }
        _ => return Err(format!("Action inconnue : {action}")),
    };
    pty::spawn(&app, &command, cols, rows, on_event)
}

// ---- Inspecteur d'app ----

#[tauri::command]
pub async fn inspect_app(path: String) -> Result<inspector::AppReport, String> {
    blocking(move || inspector::inspect(&path)).await
}

#[tauri::command]
pub async fn inspector_remove_quarantine(path: String) -> Result<(), String> {
    blocking(move || inspector::remove_quarantine(&path)).await
}

#[tauri::command]
pub fn inspector_terminal(app: AppHandle, path: String, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    pty::spawn(&app, &inspector::terminal_checks(&path)?, cols, rows, on_event)
}

// ---- VirusTotal ----

#[tauri::command]
pub async fn vt_key_saved() -> Result<bool, String> {
    blocking(|| Ok(virustotal::key_saved())).await
}

#[tauri::command]
pub async fn vt_key_set(key: String) -> Result<(), String> {
    blocking(move || virustotal::key_set(&key)).await
}

#[tauri::command]
pub async fn vt_key_delete() -> Result<(), String> {
    blocking(virustotal::key_delete).await
}

/// Empreinte SHA-256 (rien n'est envoyé).
#[tauri::command]
pub async fn vt_hash(path: String) -> Result<virustotal::Hashed, String> {
    blocking(move || virustotal::hash(&path)).await
}

/// Rapport de VirusTotal pour une empreinte. Attend son tour : 4 requêtes par minute.
#[tauri::command]
pub async fn vt_lookup(sha256: String) -> Result<virustotal::Lookup, String> {
    blocking(move || virustotal::lookup(&sha256)).await
}

/// Envoie le fichier à VirusTotal (confirmé par l'utilisateur) ; renvoie l'identifiant de l'analyse.
/// La progression arrive environ une fois par seconde ; `job` sert à annuler.
#[tauri::command]
pub async fn vt_upload(path: String, job: String, on_progress: Channel<virustotal::UploadEvent>) -> Result<String, String> {
    blocking(move || virustotal::upload(&path, &job, &|p| { let _ = on_progress.send(p); })).await
}

/// Requêtes utilisées et autorisées par heure, jour et mois.
#[tauri::command]
pub async fn vt_quotas() -> Result<virustotal::Quotas, String> {
    blocking(virustotal::quotas).await
}

/// Annule un envoi en cours.
#[tauri::command]
pub async fn vt_cancel(job: String) -> Result<(), String> {
    blocking(move || { virustotal::cancel(&job); Ok(()) }).await
}

#[tauri::command]
pub async fn vt_analysis(id: String) -> Result<virustotal::AnalysisState, String> {
    blocking(move || virustotal::analysis(&id)).await
}

// ---- Réseau ----

#[tauri::command]
pub async fn network_overview() -> Result<network::Overview, String> {
    blocking(|| Ok(network::overview())).await
}

#[derive(Serialize)]
pub struct PublicIp {
    v4: Option<String>,
    v6: Option<String>,
}

#[tauri::command]
pub async fn network_public_ip() -> Result<PublicIp, String> {
    blocking(|| Ok(PublicIp { v4: network::public_ip(false), v6: network::public_ip(true) })).await
}

#[tauri::command]
pub async fn network_flush_dns() -> Result<(), String> {
    blocking(network::flush_dns).await
}

#[tauri::command]
pub fn network_diagnostic(app: AppHandle, kind: String, host: String, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    pty::spawn(&app, &network::diagnostic_command(&kind, host.trim())?, cols, rows, on_event)
}

// ---- Ports ----

#[tauri::command]
pub async fn ports_scan(include_system: bool) -> Result<Vec<ports::ListeningPort>, String> {
    blocking(move || ports::scan(include_system)).await
}

#[tauri::command]
pub async fn ports_stop(pid: u32, force: bool, other_user: bool) -> Result<(), String> {
    blocking(move || ports::stop(pid, force, other_user)).await
}

// ---- Instantanés ----

#[tauri::command]
pub async fn snapshots_list() -> Result<Vec<snapshots::Snapshot>, String> {
    blocking(snapshots::list).await
}

#[tauri::command]
pub async fn snapshots_delete(stamps: Vec<String>, all: bool) -> Result<(), String> {
    blocking(move || snapshots::delete(&stamps, all)).await
}

// ---- Toolchains et SDK ----

#[tauri::command]
pub async fn toolchains_list() -> Result<Vec<toolchains::Item>, String> {
    blocking(|| Ok(toolchains::list())).await
}

/// Renvoie les éléments qui n'ont pas pu être supprimés, avec la raison.
#[tauri::command]
pub async fn toolchains_remove(targets: Vec<toolchains::Target>) -> Result<Vec<toolchains::Failure>, String> {
    blocking(move || Ok(toolchains::remove(&targets))).await
}

/// Nom de l'utilisateur courant (les ports d'autres utilisateurs demandent les droits administrateur).
#[tauri::command]
pub fn current_user() -> String {
    std::env::var("USER").unwrap_or_default()
}

// ---- Éléments de démarrage ----

#[tauri::command]
pub async fn launch_items_list() -> Result<Vec<launch_items::LaunchItem>, String> {
    blocking(|| Ok(launch_items::list())).await
}

/// `enable` : réactive ; sinon désactive. Une seule autorisation pour tous les éléments système.
#[tauri::command]
pub async fn launch_items_set_enabled(paths: Vec<String>, enable: bool) -> Result<(), String> {
    let action = if enable { launch_items::Action::Enable } else { launch_items::Action::Disable };
    blocking(move || launch_items::set_enabled(&paths, action)).await
}

/// Renvoie les chemins qui n'ont pas pu être mis à la Corbeille.
#[tauri::command]
pub async fn launch_items_trash(paths: Vec<String>) -> Result<Vec<String>, String> {
    blocking(move || launch_items::move_to_trash(&paths)).await
}

#[tauri::command]
pub async fn launch_items_plist(path: String) -> Result<String, String> {
    blocking(move || launch_items::plist_text(&path)).await
}

// ---- Ouverture de session (System Events) ----

#[tauri::command]
pub async fn login_items_list() -> Result<Vec<login_items::LoginItem>, String> {
    blocking(login_items::list).await
}

#[tauri::command]
pub async fn login_items_remove(targets: Vec<login_items::Target>) -> Result<(), String> {
    blocking(move || login_items::remove(&targets)).await
}

// ---- Apps par défaut ----

#[tauri::command]
pub async fn default_apps_list(custom: Vec<String>) -> Result<Vec<default_apps::Entry>, String> {
    blocking(move || Ok(default_apps::list(&custom))).await
}

/// Extension normalisée si macOS la connaît, sinon `null`.
#[tauri::command]
pub async fn default_apps_check_extension(text: String) -> Result<Option<String>, String> {
    blocking(move || Ok(default_apps::known_extension(&text))).await
}

/// Renvoie les refus, avec le message de macOS.
#[tauri::command]
pub async fn default_apps_set(app: String, targets: Vec<String>) -> Result<Vec<default_apps::Refusal>, String> {
    blocking(move || default_apps::set_default(&app, &targets)).await
}

// ---- Icônes ----

/// Icônes demandées (« file:<chemin> » ou « type:<UTType> »), en data URL ; `null` si introuvable.
/// Synchrone : Tauri l'exécute sur le fil principal, où AppKit est à l'aise.
#[tauri::command]
pub fn icons(cache: State<'_, IconCache>, sources: Vec<String>, pixels: u32) -> Result<HashMap<String, Option<String>>, String> {
    let mut cache = cache.0.lock().map_err(|e| e.to_string())?;
    Ok(sources.into_iter().take(400).map(|source| {
        let key = format!("{pixels}|{source}");
        let value = cache.entry(key).or_insert_with(|| icons::data_url(&source, pixels)).clone();
        (source, value)
    }).collect())
}

// ---- Réglages cachés ----

#[derive(Serialize)]
pub struct TweaksCatalog {
    groups: Vec<tweaks::Group>,
    maintenance: Vec<tweaks::Maintenance>,
}

#[tauri::command]
pub fn tweaks_catalog() -> TweaksCatalog {
    TweaksCatalog { groups: tweaks::catalog(), maintenance: tweaks::maintenance() }
}

#[tauri::command]
pub async fn tweaks_values() -> Result<HashMap<String, tweaks::Value>, String> {
    blocking(|| Ok(tweaks::values())).await
}

/// Sans valeur : revient au réglage de macOS. Renvoie l'app relancée.
#[tauri::command]
pub async fn tweaks_set(id: String, value: Option<tweaks::Value>) -> Result<Option<String>, String> {
    blocking(move || tweaks::set(&id, value).map(|app| app.map(str::to_string))).await
}

#[tauri::command]
pub async fn tweaks_maintenance(id: String) -> Result<(), String> {
    blocking(move || tweaks::run_maintenance(&id)).await
}

// ---- /etc/hosts ----

#[derive(Serialize)]
pub struct HostsContent {
    text: String,
    entries: Vec<hosts::Entry>,
}

#[tauri::command]
pub async fn hosts_read() -> Result<HostsContent, String> {
    blocking(|| { let text = hosts::read()?; Ok(HostsContent { entries: hosts::entries(&text), text }) }).await
}

/// Mode liste : `entries` sont les entrées voulues (celles absentes sont supprimées).
/// Mode texte : `text` remplace tout. `base` est le texte lu, pour détecter un changement entre-temps.
#[tauri::command]
pub async fn hosts_save(base: String, entries: Option<Vec<hosts::Entry>>, text: Option<String>) -> Result<(), String> {
    blocking(move || {
        let text = match (entries, text) {
            (Some(entries), _) => hosts::apply(&base, &entries)?,
            (None, Some(text)) => text,
            _ => return Err("Rien à enregistrer.".into()),
        };
        hosts::save(&base, &text)
    }).await
}

// ---- SSH ----

#[tauri::command]
pub async fn ssh_keys() -> Result<ssh::keys::Keys, String> {
    blocking(|| Ok(ssh::keys::list())).await
}

/// Texte de la clé publique (fichier de ~/.ssh, ou clé de l'agent par son empreinte), à copier.
#[tauri::command]
pub async fn ssh_public_key(name: Option<String>, fingerprint: Option<String>) -> Result<String, String> {
    blocking(move || match (name, fingerprint) {
        (Some(name), _) => ssh::keys::public_key_text(&name),
        (None, Some(fp)) => ssh::keys::agent_key(&fp).map(|k| k.public_key),
        _ => Err("Clé manquante.".into()),
    }).await
}

#[tauri::command]
pub async fn ssh_key_trash(name: String) -> Result<(), String> {
    blocking(move || ssh::keys::move_to_trash(&name)).await
}

#[tauri::command]
pub async fn ssh_save_agent_key(fingerprint: String, file_name: String) -> Result<String, String> {
    blocking(move || ssh::keys::save_agent_public_key(&fingerprint, &file_name)).await
}

#[tauri::command]
pub async fn ssh_one_password() -> Result<ssh::OnePassword, String> {
    blocking(|| Ok(ssh::one_password())).await
}

#[tauri::command]
pub async fn ssh_open_one_password() -> Result<(), String> {
    blocking(|| {
        crate::sys::process::run("/usr/bin/open", &["-b", ssh::ONE_PASSWORD_ID], &[]).map(|_| ()).map_err(|e| e.to_string())
    }).await
}

#[derive(Serialize)]
pub struct SshConfig {
    text: String,
    file: ssh::config::ConfigFile,
}

#[tauri::command]
pub async fn ssh_config_read() -> Result<SshConfig, String> {
    blocking(|| { let text = ssh::config::read(); Ok(SshConfig { file: ssh::config::parse(&text), text }) }).await
}

/// `blocks` : les blocs voulus, dans l'ordre (un bloc absent est supprimé).
#[tauri::command]
pub async fn ssh_config_save(base: String, blocks: Vec<ssh::config::BlockEdit>) -> Result<(), String> {
    blocking(move || {
        let text = ssh::config::apply(&base, &blocks)?;
        ssh::config::save(&base, &text)
    }).await
}

#[tauri::command]
pub async fn ssh_test(alias: String) -> Result<ssh::config::Test, String> {
    blocking(move || ssh::config::test(&alias)).await
}

#[derive(Serialize)]
pub struct KnownHosts {
    text: String,
    entries: Vec<ssh::known_hosts::Entry>,
}

#[tauri::command]
pub async fn ssh_known_hosts() -> Result<KnownHosts, String> {
    blocking(|| { let text = ssh::known_hosts::read(); Ok(KnownHosts { entries: ssh::known_hosts::parse(&text), text }) }).await
}

#[tauri::command]
pub async fn ssh_known_remove_lines(base: String, lines: Vec<usize>) -> Result<(), String> {
    blocking(move || ssh::known_hosts::remove_lines(&base, &lines)).await
}

/// Vrai si des entrées ont été supprimées.
#[tauri::command]
pub async fn ssh_known_remove_host(host: String) -> Result<bool, String> {
    blocking(move || ssh::known_hosts::remove_host(&host)).await
}

/// Opération SSH dans le terminal intégré (phrases de passe, mots de passe, questions de ssh).
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTerminal {
    action: String,
    name: Option<String>,
    fingerprint: Option<String>,
    comment: Option<String>,
    key_type: Option<ssh::keys::KeyType>,
    file_name: Option<String>,
    keychain: Option<bool>,
    alias: Option<String>,
    destination: Option<String>,
}

fn ssh_terminal_line(r: SshTerminal) -> Result<String, String> {
    use ssh::{config, keys};
    let line = match r.action.as_str() {
        "generate" => keys::generate_command(r.key_type.unwrap_or(keys::KeyType::Ed25519), r.file_name.as_deref().unwrap_or(""),
                                             r.comment.as_deref().unwrap_or(""), r.keychain.unwrap_or(false))?,
        "changePassphrase" | "changeComment" | "addToAgent" | "removeFromAgent" =>
            keys::key_command(&r.action, r.name.as_deref().ok_or("Clé manquante.")?, r.comment.as_deref())?,
        "testInteractive" => config::interactive_test_command(r.alias.as_deref().ok_or("Hôte manquant.")?)?,
        "copyId" => {
            let public = match (&r.name, &r.fingerprint) {
                (Some(name), _) => keys::find(name)?.public_path.ok_or("Cette clé n'a pas de clé publique.")?,
                (None, Some(fp)) => keys::temporary_public_key(fp)?,
                _ => return Err("Clé manquante.".into()),
            };
            let destination = match (&r.alias, &r.destination) {
                (Some(alias), _) => config::saved_alias(alias)?,
                (None, Some(d)) if config::valid_destination(d.trim()) => d.trim().to_string(),
                _ => return Err("Destination invalide : « utilisateur@adresse ».".into()),
            };
            keys::copy_id_command(&public, &destination)
        }
        other => return Err(format!("Action inconnue : {other}")),
    };
    Ok(ssh::terminal_prefix() + &line)
}

#[tauri::command]
pub async fn ssh_terminal(app: AppHandle, request: SshTerminal, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    // Lecture de ~/.ssh et de l'agent : hors du fil principal
    let line = blocking(move || ssh_terminal_line(request)).await?;
    pty::spawn(&app, &line, cols, rows, on_event)
}

// ---- Homebrew ----

fn brew_path() -> Result<String, String> {
    homebrew::locate().ok_or_else(|| "Homebrew n'est pas installé.".into())
}

fn brew_snapshot(cache: &State<'_, homebrew::BrewCache>) -> Result<homebrew::Cache, String> {
    Ok(cache.0.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
pub async fn brew_status(app: AppHandle, cache: State<'_, homebrew::BrewCache>) -> Result<homebrew::Status, String> {
    let status = blocking(homebrew::status).await?;
    cache.0.lock().map_err(|e| e.to_string())?.status = status.clone();
    // Le menu de la barre des menus suit ce que la page vient de lire
    if status.brew_path.is_some() {
        crate::monitor::sync_homebrew(&app, &status.outdated);
    }
    Ok(status)
}

/// `brew update` : télécharge la liste des dernières versions (quelques secondes à une minute).
#[tauri::command]
pub async fn brew_update_index() -> Result<(), String> {
    blocking(|| {
        let out = homebrew::run(&brew_path()?, &["update"]).map_err(|e| e.to_string())?;
        if out.success { Ok(()) } else { Err(out.combined.lines().last().unwrap_or("brew update").to_string()) }
    }).await
}

/// Ce que `brew cleanup` et `brew autoremove` libéreraient, sans rien supprimer.
#[tauri::command]
pub async fn brew_maintenance() -> Result<homebrew::Maintenance, String> {
    blocking(|| Ok(homebrew::maintenance(&brew_path()?))).await
}

#[tauri::command]
pub async fn brew_service(cache: State<'_, homebrew::BrewCache>, name: String, action: String) -> Result<(), String> {
    let known = brew_snapshot(&cache)?.status.services.iter().any(|s| s.name == name);
    if !known || !["start", "stop", "restart"].contains(&action.as_str()) { return Err("Service ou action inconnus.".into()); }
    blocking(move || {
        let out = homebrew::run(&brew_path()?, &["services", &action, &name]).map_err(|e| e.to_string())?;
        if out.success { Ok(()) } else { Err(out.combined.trim().lines().last().unwrap_or("").to_string()) }
    }).await
}

/// Met la copie bloquante du Caskroom à la Corbeille, sans toucher à l'app installée.
#[tauri::command]
pub async fn brew_repair(cache: State<'_, homebrew::BrewCache>, leftover: String) -> Result<(), String> {
    if !brew_snapshot(&cache)?.status.stuck.iter().any(|s| s.leftover_path == leftover) { return Err("Copie inconnue.".into()); }
    blocking(move || crate::disk::trash::move_to_trash(std::path::Path::new(&leftover))).await
}

#[tauri::command]
pub async fn brew_coherence(cache: State<'_, homebrew::BrewCache>) -> Result<homebrew::Coherence, String> {
    let packages = brew_snapshot(&cache)?.status.packages;
    let result = blocking(move || Ok(homebrew::coherence(&packages))).await?;
    let mut c = cache.0.lock().map_err(|e| e.to_string())?;
    c.duplicates = result.duplicates.iter().flat_map(|d| d.copies.iter().map(|x| x.path.clone())).collect();
    c.adoptable = result.adoptable.iter().map(|a| (a.path.clone(), a.clone())).collect();
    Ok(result)
}

/// Met une copie en double à la Corbeille (récupérable).
#[tauri::command]
pub async fn brew_trash_copy(cache: State<'_, homebrew::BrewCache>, path: String) -> Result<(), String> {
    if !brew_snapshot(&cache)?.duplicates.contains(&path) { return Err("Copie inconnue.".into()); }
    blocking(move || crate::disk::trash::move_to_trash(std::path::Path::new(&path))).await
}

/// Fait oublier une app à Homebrew sans y toucher : son dossier du Caskroom part à la Corbeille.
#[tauri::command]
pub async fn brew_forget(cache: State<'_, homebrew::BrewCache>, cask: String) -> Result<(), String> {
    let snapshot = brew_snapshot(&cache)?;
    if !snapshot.status.packages.iter().any(|p| p.kind == homebrew::Kind::Cask && p.name == cask) { return Err("Cask inconnu.".into()); }
    let prefix = snapshot.status.prefix.ok_or("Homebrew n'est pas installé.")?;
    blocking(move || crate::disk::trash::move_to_trash(&std::path::Path::new(&prefix).join("Caskroom").join(&cask))).await
}

/// Paquets installés qui dépendent de chaque formule.
#[tauri::command]
pub async fn brew_dependents(cache: State<'_, homebrew::BrewCache>, formulae: Vec<String>) -> Result<HashMap<String, Vec<String>>, String> {
    let packages = brew_snapshot(&cache)?.status.packages;
    let names: Vec<String> = formulae.into_iter().filter(|n| packages.iter().any(|p| p.kind == homebrew::Kind::Formula && &p.name == n)).collect();
    blocking(move || Ok(homebrew::dependents(&brew_path()?, &names))).await
}

/// Fiche détaillée d'un paquet installé (brew info --json, dépendants, taille).
#[tauri::command]
pub async fn brew_info(cache: State<'_, homebrew::BrewCache>, id: String) -> Result<homebrew::Details, String> {
    let package = brew_snapshot(&cache)?.status.packages.into_iter().find(|p| p.id == id).ok_or("Paquet inconnu.")?;
    blocking(move || homebrew::details(&brew_path()?, &package)).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrewTerminal {
    action: String,
    #[serde(default)]
    ids: Vec<String>,
    id: Option<String>,
    #[serde(default)]
    all: bool,
    #[serde(default)]
    zap: bool,
    #[serde(default)]
    force: bool,
    path: Option<String>,
    leftover: Option<String>,
}

fn brew_terminal_line(cache: homebrew::Cache, r: BrewTerminal) -> Result<String, String> {
    use homebrew::{command, Kind};
    if r.action == "install" { return Ok(homebrew::INSTALL_COMMAND.into()); }
    let brew = brew_path()?;
    let package = |id: &Option<String>| cache.status.packages.iter().find(|p| Some(&p.id) == id.as_ref()).ok_or_else(|| "Paquet inconnu.".to_string());
    Ok(match r.action.as_str() {
        "upgrade" if r.all => command(&brew, &["upgrade"]),
        "upgrade" => {
            let items: Vec<&homebrew::Outdated> = cache.status.outdated.iter().filter(|o| r.ids.contains(&o.id)).collect();
            if items.is_empty() { return Err("Aucune mise à jour choisie.".into()); }
            homebrew::upgrade_command(&brew, &items)
        }
        "info" => { let p = package(&r.id)?; command(&brew, &["info", if p.kind == Kind::Cask { "--cask" } else { "--formula" }, &p.name]) }
        "pin" => {
            let p = package(&r.id)?;
            if p.kind != Kind::Formula { return Err("Seules les formules s'épinglent.".into()); }
            command(&brew, &[if p.pinned { "unpin" } else { "pin" }, &p.name])
        }
        "uninstall" => {
            let targets: Vec<&homebrew::Package> = cache.status.packages.iter().filter(|p| r.ids.contains(&p.id)).collect();
            if targets.is_empty() { return Err("Aucun paquet choisi.".into()); }
            homebrew::uninstall_command(&brew, &targets, r.zap, r.force)
        }
        "adopt" => {
            let a = r.path.as_ref().and_then(|p| cache.adoptable.get(p)).ok_or("App inconnue : relance l'analyse.")?;
            command(&brew, &["install", "--cask", if a.version_matches { "--adopt" } else { "--force" }, &a.cask])
        }
        "adoptMany" => {
            // Plusieurs apps : adoptions (même version) puis remplacements, chacun dans sa commande
            // pour qu'un cask en échec n'empêche pas les autres
            let apps: Vec<&homebrew::Adoptable> = r.ids.iter().filter_map(|p| cache.adoptable.get(p)).collect();
            if apps.is_empty() { return Err("Aucune app choisie : relance l'analyse.".into()); }
            let mut parts = Vec::new();
            for (matches, flag) in [(true, "--adopt"), (false, "--force")] {
                let casks: Vec<&str> = apps.iter().filter(|a| a.version_matches == matches).map(|a| a.cask.as_str()).collect();
                let mut seen = std::collections::HashSet::new();
                for cask in casks.into_iter().filter(|c| seen.insert(*c)) {
                    parts.push(command(&brew, &["install", "--cask", flag, cask]));
                }
            }
            parts.join("; ")
        }
        "reinstallCask" => {
            let p = package(&r.id)?;
            if p.kind != Kind::Cask { return Err("Cask inconnu.".into()); }
            // « reinstall » et non « upgrade », qui ne fait rien si la version notée est la dernière
            command(&brew, &["reinstall", "--cask", &p.name])
        }
        "repairUpgrade" => {
            // La copie bloquante part à la Corbeille, puis la mise à jour est relancée
            let stuck = cache.status.stuck.iter().find(|s| Some(&s.leftover_path) == r.leftover.as_ref()).ok_or("Copie inconnue.")?;
            crate::disk::trash::move_to_trash(std::path::Path::new(&stuck.leftover_path))?;
            command(&brew, &["upgrade", "--cask", &stuck.cask])
        }
        "cleanup" => command(&brew, &["cleanup", "--prune=all"]),
        "autoremove" => command(&brew, &["autoremove"]),
        "doctor" => command(&brew, &["doctor"]),
        other => return Err(format!("Action inconnue : {other}")),
    })
}

#[tauri::command]
pub async fn brew_terminal(app: AppHandle, cache: State<'_, homebrew::BrewCache>, request: BrewTerminal, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    let snapshot = brew_snapshot(&cache)?;
    let line = blocking(move || brew_terminal_line(snapshot, request)).await?;
    pty::spawn(&app, &line, cols, rows, on_event)
}

// ---- Réseau : Wi-Fi, débit, appareils ----

/// `null` si le Mac n'est pas connecté en Wi-Fi.
#[tauri::command]
pub async fn network_wifi() -> Result<Option<netinfo::Wifi>, String> {
    blocking(|| Ok(netinfo::wifi())).await
}

/// Test de débit de macOS (networkQuality), environ 20 secondes.
#[tauri::command]
pub async fn network_speed_test() -> Result<netinfo::SpeedTest, String> {
    blocking(netinfo::speed_test).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lan {
    devices: Vec<netinfo::Device>,
    diagnostic: netinfo::Diagnostic,
    /// Date de la base des fabricants, si elle a été téléchargée.
    oui_date: Option<i64>,
}

/// `scan` : sonde d'abord le sous-réseau pour faire apparaître les appareils silencieux.
#[tauri::command]
pub async fn network_devices(scan: bool, admin: Option<bool>) -> Result<Lan, String> {
    blocking(move || {
        let (devices, diagnostic) = netinfo::devices(scan, admin.unwrap_or(false))?;
        Ok(Lan { devices, diagnostic, oui_date: netinfo::oui_date() })
    }).await
}

/// Télécharge la base des fabricants de l'IEEE. Renvoie le nombre de préfixes.
#[tauri::command]
pub async fn network_download_vendors() -> Result<usize, String> {
    blocking(netinfo::download_oui).await
}

// ---- Localisation (nom du réseau Wi-Fi) ----

#[tauri::command]
pub fn location_status() -> crate::sys::location::Status {
    crate::sys::location::status()
}

/// Affiche la demande d'autorisation de macOS (sur le fil principal).
#[tauri::command]
pub fn location_request(app: AppHandle) -> Result<(), String> {
    app.run_on_main_thread(crate::sys::location::request).map_err(|e| e.to_string())
}
