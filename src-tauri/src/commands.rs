//! Commandes Tauri appelées par la page. Chacune est fine : la logique vit dans les modules.

use crate::sys::process::shell_join;
use crate::sys::pty::{self, PtyEvent};
use crate::mole::command::{self as mole_command, CommandInput, Preview};
use crate::mole::detect::{self, MoleState};
use crate::mole::status::{self as mole_status, StatusEvent, StatusWatchers};
use crate::mole::{manifest, update};
use serde::Serialize;
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

/// Dernier état connu de Mole (chemin de `mo`), pour ne pas le rechercher à chaque lancement.
#[derive(Default)]
pub struct MoleCache(Mutex<Option<MoleState>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: &'static str,
    /// « aarch64 » ou « x86_64 » : certaines commandes de Mole sont réservées à Apple Silicon.
    arch: &'static str,
    /// Numéro de build (CFBundleVersion), absent hors de l'app empaquetée.
    build: Option<String>,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo { version: env!("CARGO_PKG_VERSION"), arch: std::env::consts::ARCH, build: bundle_build() }
}

#[cfg(target_os = "macos")]
fn bundle_build() -> Option<String> {
    use objc2_foundation::{NSBundle, NSString};
    let value = NSBundle::mainBundle().objectForInfoDictionaryKey(&NSString::from_str("CFBundleVersion"))?;
    let build = value.downcast::<NSString>().ok()?.to_string();
    (!build.is_empty()).then_some(build)
}

#[cfg(not(target_os = "macos"))]
fn bundle_build() -> Option<String> {
    None
}

/// Catalogue des commandes de Mole (mole-commands.json, embarqué à la compilation).
#[tauri::command]
pub fn mole_manifest() -> Result<manifest::CommandManifest, String> {
    manifest::bundled().map_err(|e| e.to_string())
}

/// Où est `mo`, sa version, comment il a été installé. Rapide, sans réseau.
#[tauri::command]
pub async fn mole_detect(cache: State<'_, MoleCache>) -> Result<MoleState, String> {
    let state = tauri::async_runtime::spawn_blocking(detect::detect).await.map_err(|e| e.to_string())?;
    *cache.0.lock().map_err(|e| e.to_string())? = Some(state.clone());
    Ok(state)
}

/// Dernière version de Mole publiée sur GitHub (une requête, `null` si hors ligne).
#[tauri::command]
pub async fn mole_latest() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(update::latest_version).await.map_err(|e| e.to_string())
}

fn installed_mole(cache: &MoleCache) -> Result<MoleState, String> {
    let cached = cache.0.lock().map_err(|e| e.to_string())?.clone();
    let state = cached.unwrap_or_else(detect::detect);
    match state {
        MoleState::Missing => Err("Mole n'est pas installé.".into()),
        installed => Ok(installed),
    }
}

/// Ce que la fiche affiche : arguments, vraie exécution ou aperçu, option dangereuse.
#[tauri::command]
pub fn mole_preview(command_id: String, input: CommandInput) -> Result<Preview, String> {
    let manifest = manifest::bundled().map_err(|e| e.to_string())?;
    let command = mole_command::find(&manifest, &command_id).map_err(|e| e.to_string())?;
    mole_command::preview(command, &input).map_err(|e| e.to_string())
}

/// Lance une commande du manifeste (ou une de ses actions) dans le terminal intégré.
/// La ligne exécutée est construite ici, à partir du manifeste : jamais reçue de la page.
#[tauri::command]
pub fn mole_run(
    app: AppHandle,
    cache: State<'_, MoleCache>,
    command_id: String,
    input: CommandInput,
    action_id: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    let manifest = manifest::bundled().map_err(|e| e.to_string())?;
    let command = mole_command::find(&manifest, &command_id).map_err(|e| e.to_string())?;
    if command.argv.is_empty() {
        return Err(format!("{command_id} n'a pas de commande Mole à lancer."));
    }
    let arguments = match &action_id {
        Some(action) => mole_command::action_arguments(command, action),
        None => mole_command::arguments(command, &input),
    }
    .map_err(|e| e.to_string())?;
    let mole = installed_mole(&cache)?;

    let is_update = command.mode == manifest::Mode::Update && arguments.first().map(String::as_str) == Some("update");
    let command_line = if is_update {
        update::update_command(&mole, &arguments).ok_or("Mole n'est pas installé.")?
    } else {
        let MoleState::Installed { path, .. } = &mole else { unreachable!() };
        let mut all = vec![path.clone()];
        all.extend(arguments);
        shell_join(&all)
    };
    pty::spawn(&app, &command_line, cols, rows, on_event)
}

/// Installe Mole (Homebrew s'il est présent, sinon le script officiel).
#[tauri::command]
pub fn mole_install(app: AppHandle, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    pty::spawn(&app, &update::install_command(), cols, rows, on_event)
}

/// Met Mole à jour, selon la façon dont il a été installé.
#[tauri::command]
pub fn mole_update(app: AppHandle, cache: State<'_, MoleCache>, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    let mole = installed_mole(&cache)?;
    let command_line = update::update_command(&mole, &["update".to_string()]).ok_or("Mole n'est pas installé.")?;
    pty::spawn(&app, &command_line, cols, rows, on_event)
}

fn mo_path(cache: &MoleCache) -> Result<String, String> {
    match installed_mole(cache)? {
        MoleState::Installed { path, .. } => Ok(path),
        MoleState::Missing => Err("Mole n'est pas installé.".into()),
    }
}

/// Une mesure de l'état du Mac (`mo status --json`).
#[tauri::command]
pub async fn mole_status(cache: State<'_, MoleCache>) -> Result<serde_json::Value, String> {
    let mo = mo_path(&cache)?;
    tauri::async_runtime::spawn_blocking(move || mole_status::json(&mo, &["status", "--json"]))
        .await
        .map_err(|e| e.to_string())?
}

/// Mesures en continu (`mo status --watch`), jusqu'à `mole_status_stop`.
#[tauri::command]
pub fn mole_status_watch(
    cache: State<'_, MoleCache>,
    watchers: State<'_, StatusWatchers>,
    on_event: Channel<StatusEvent>,
) -> Result<u32, String> {
    let mo = mo_path(&cache)?;
    watchers.start(&mo, on_event)
}

#[tauri::command]
pub fn mole_status_stop(watchers: State<'_, StatusWatchers>, id: u32) {
    watchers.stop(id);
}

/// Historique des opérations et suppressions de Mole (`mo history --json --limit N`).
#[tauri::command]
pub async fn mole_history(cache: State<'_, MoleCache>, limit: u32) -> Result<serde_json::Value, String> {
    let mo = mo_path(&cache)?;
    let limit = limit.clamp(1, 1000).to_string();
    tauri::async_runtime::spawn_blocking(move || mole_status::json(&mo, &["history", "--json", "--limit", &limit]))
        .await
        .map_err(|e| e.to_string())?
}

/// Touch ID pour sudo activé (ligne pam_tid.so), comme `mo touchid status`.
#[tauri::command]
pub async fn mole_touchid_status() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crate::mole::integrations::touchid_enabled).await.map_err(|e| e.to_string())
}

/// Shells où la complétion de `mo` est installée.
#[tauri::command]
pub async fn mole_completion_status() -> Result<crate::mole::integrations::Completion, String> {
    tauri::async_runtime::spawn_blocking(crate::mole::integrations::completion).await.map_err(|e| e.to_string())
}

/// Dossiers scannés par `mo purge` (~/.config/mole/purge_paths).
#[tauri::command]
pub async fn mole_purge_paths_get() -> Result<crate::mole::purge_paths::PurgePaths, String> {
    tauri::async_runtime::spawn_blocking(crate::mole::purge_paths::read).await.map_err(|e| e.to_string())?
}

/// Remplace les dossiers scannés par `mo purge` ; liste vide : dossiers habituels de Mole.
#[tauri::command]
pub async fn mole_purge_paths_set(paths: Vec<String>) -> Result<crate::mole::purge_paths::PurgePaths, String> {
    tauri::async_runtime::spawn_blocking(move || crate::mole::purge_paths::write(paths)).await.map_err(|e| e.to_string())?
}

/// Préférences de la version Swift (reprises une fois, au premier lancement de la version Tauri).
#[tauri::command]
pub async fn swift_preferences() -> Result<Option<crate::sys::swift_prefs::SwiftPrefs>, String> {
    tauri::async_runtime::spawn_blocking(crate::sys::swift_prefs::read).await.map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    full_disk_access: crate::sys::permissions::Status,
    /// `null` en développement (pas d'app .app).
    app_path: Option<String>,
}

#[tauri::command]
pub fn permissions() -> Permissions {
    Permissions { full_disk_access: crate::sys::permissions::full_disk_access(), app_path: crate::sys::permissions::app_bundle() }
}
