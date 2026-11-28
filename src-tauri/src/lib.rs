//! Octopus — interface graphique pour Mole et outils d'entretien du Mac.
//!
//! Principe : Rust possède le système (processus, fichiers, droits), React l'affichage.
//! La page n'exécute jamais de commande elle-même : elle appelle les commandes typées
//! enregistrées ci-dessous.

mod commands;
mod disk;
mod mole;
mod sys;
mod tools;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(sys::pty::PtyState::default())
        .manage(commands::MoleCache::default())
        .manage(mole::status::StatusWatchers::default())
        .manage(disk::commands::DiskState::default())
        .manage(tools::commands::UpdatesCache::default())
        .manage(sys::icons::IconCache::default())
        .manage(tools::homebrew::BrewCache::default())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::swift_preferences,
            commands::permissions,
            commands::mole_manifest,
            commands::mole_detect,
            commands::mole_latest,
            commands::mole_preview,
            commands::mole_run,
            commands::mole_install,
            commands::mole_update,
            commands::mole_status,
            commands::mole_status_watch,
            commands::mole_status_stop,
            commands::mole_history,
            disk::commands::disk_scan,
            disk::commands::disk_cancel,
            disk::commands::disk_tree,
            disk::commands::disk_lists,
            disk::commands::disk_trash,
            tools::commands::security_checks,
            tools::commands::security_remediator_scans,
            tools::commands::security_list_updates,
            tools::commands::security_run,
            tools::commands::inspect_app,
            tools::commands::inspector_remove_quarantine,
            tools::commands::inspector_terminal,
            tools::commands::network_overview,
            tools::commands::network_public_ip,
            tools::commands::network_flush_dns,
            tools::commands::network_diagnostic,
            tools::commands::network_wifi,
            tools::commands::network_speed_test,
            tools::commands::network_devices,
            tools::commands::network_download_vendors,
            tools::commands::location_status,
            tools::commands::location_request,
            tools::commands::ports_scan,
            tools::commands::ports_stop,
            tools::commands::snapshots_list,
            tools::commands::snapshots_delete,
            tools::commands::current_user,
            tools::commands::launch_items_list,
            tools::commands::launch_items_set_enabled,
            tools::commands::launch_items_trash,
            tools::commands::launch_items_plist,
            tools::commands::default_apps_list,
            tools::commands::default_apps_check_extension,
            tools::commands::default_apps_set,
            tools::commands::icons,
            tools::commands::tweaks_catalog,
            tools::commands::tweaks_values,
            tools::commands::tweaks_set,
            tools::commands::tweaks_maintenance,
            tools::commands::hosts_read,
            tools::commands::hosts_save,
            tools::commands::ssh_keys,
            tools::commands::ssh_public_key,
            tools::commands::ssh_key_trash,
            tools::commands::ssh_save_agent_key,
            tools::commands::ssh_one_password,
            tools::commands::ssh_open_one_password,
            tools::commands::ssh_config_read,
            tools::commands::ssh_config_save,
            tools::commands::ssh_test,
            tools::commands::ssh_known_hosts,
            tools::commands::ssh_known_remove_lines,
            tools::commands::ssh_known_remove_host,
            tools::commands::ssh_terminal,
            tools::commands::brew_status,
            tools::commands::brew_update_index,
            tools::commands::brew_maintenance,
            tools::commands::brew_service,
            tools::commands::brew_repair,
            tools::commands::brew_coherence,
            tools::commands::brew_trash_copy,
            tools::commands::brew_forget,
            tools::commands::brew_dependents,
            tools::commands::brew_info,
            tools::commands::brew_terminal,
            sys::pty::pty_write,
            sys::pty::pty_resize,
            sys::pty::pty_kill,
        ])
        .run(tauri::generate_context!())
        .expect("impossible de lancer Octopus");
}
