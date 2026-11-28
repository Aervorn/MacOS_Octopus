//! Commandes de la page pour la surveillance, les notifications et l'ouverture à la connexion.

use super::settings::{Finding, Settings};
use super::Monitor;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub settings: Settings,
    pub findings: Vec<Finding>,
    /// Une passe de vérifications est en cours.
    pub busy: bool,
    /// Dernier passage de chaque vérification (secondes Unix).
    pub last_run: std::collections::BTreeMap<String, u64>,
}

impl MonitorInfo {
    pub fn of(monitor: &Monitor) -> Self {
        MonitorInfo {
            settings: monitor.settings(),
            findings: monitor.findings(),
            busy: monitor.is_busy(),
            last_run: monitor.read(|s| s.runtime.last_run.clone()),
        }
    }
}

#[tauri::command]
pub fn monitor_get(monitor: State<'_, Monitor>) -> MonitorInfo {
    MonitorInfo::of(&monitor)
}

/// Enregistre les réglages. Une vérification qui vient d'être activée passe tout de suite.
#[tauri::command]
pub fn monitor_set(app: AppHandle, settings: Settings) -> MonitorInfo {
    let monitor = app.state::<Monitor>();
    let before = monitor.settings();
    monitor.update(|s| s.settings = settings.clone());
    super::refresh_tray(&app);
    let newly_enabled = settings.checks.iter().any(|(id, c)| {
        settings.check(id).is_some() && (before.check(id).is_none() || before.checks.get(id) != Some(c))
    });
    if newly_enabled {
        // Pas « forcé » : seules les vérifications dues (jamais passées) tournent
        let app = app.clone();
        std::thread::spawn(move || {
            super::run_checks(&app, false);
            super::deliver(&app);
        });
    }
    MonitorInfo::of(&monitor)
}

/// Paquets Homebrew exclus des mises à jour (réglage de la page).
#[tauri::command]
pub fn monitor_set_brew_excluded(app: AppHandle, monitor: State<'_, Monitor>, cache: State<'_, crate::tools::homebrew::BrewCache>, ids: Vec<String>) {
    monitor.update(|s| s.runtime.brew_excluded = ids);
    // Dernière liste lue par l'outil Homebrew, s'il a été ouvert : le menu suit les exclusions
    let status = cache.0.lock().map(|c| c.status.clone()).ok();
    if let Some(status) = status.filter(|s| s.brew_path.is_some()) {
        super::sync_homebrew(&app, &status.outdated);
    }
}

#[tauri::command]
pub fn monitor_check_now(app: AppHandle) {
    super::check_now(&app);
}

/// L'utilisateur a vu le résultat (ouverture de l'outil) : pour les éléments de démarrage, les
/// nouveaux deviennent connus et l'alerte disparaît.
#[tauri::command]
pub fn monitor_acknowledge(app: AppHandle, check: String) {
    let monitor = app.state::<Monitor>();
    if check == "launchItems" {
        monitor.update(|s| {
            super::checks::acknowledge_launch_items(&mut s.runtime);
            s.runtime.findings.remove("launchItems");
            s.runtime.notified.remove("launchItems");
        });
        super::notify_page(&app);
        super::refresh_tray(&app);
    }
}

#[tauri::command]
pub async fn notifications_permission() -> Result<&'static str, String> {
    tauri::async_runtime::spawn_blocking(super::permission::status).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn notifications_request() -> Result<&'static str, String> {
    tauri::async_runtime::spawn_blocking(super::permission::request).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn notifications_test(app: AppHandle) {
    super::test_notification(&app);
}

#[tauri::command]
pub fn autostart_get(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn autostart_set(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let launcher = app.autolaunch();
    let result = if enabled { launcher.enable() } else { launcher.disable() };
    result.map_err(|e| e.to_string())?;
    Ok(launcher.is_enabled().unwrap_or(enabled))
}
