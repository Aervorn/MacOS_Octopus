//! Octopus — interface graphique pour Mole et outils d'entretien du Mac.
//!
//! Principe : Rust possède le système (processus, fichiers, droits), React l'affichage.
//! La page n'exécute jamais de commande elle-même : elle appelle les commandes typées
//! enregistrées ci-dessous.

mod commands;
mod disk;
mod menu;
mod mole;
mod monitor;
mod sys;
mod tools;
mod window_frame;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        // Ouverture à la connexion (LaunchAgent), sans fenêtre si la barre des menus est activée
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![monitor::BACKGROUND_ARG]),
        ))
        .manage(sys::pty::PtyState::default())
        .manage(commands::MoleCache::default())
        .manage(mole::status::StatusWatchers::default())
        .manage(disk::commands::DiskState::default())
        .manage(tools::commands::UpdatesCache::default())
        .manage(sys::icons::IconCache::default())
        .manage(tools::homebrew::BrewCache::default())
        .setup(|app| {
            // Menu en français en attendant la langue choisie (la page l'envoie au lancement)
            menu::install(app.handle(), "fr")?;
            // Taille et position de la fenêtre retenues d'un lancement à l'autre (par macOS)
            if let Some(window) = app.get_webview_window("main") {
                window_frame::remember(&window);
            }
            // Surveillance en arrière-plan et barre des menus
            let data_dir = app.path().app_data_dir()?;
            app.manage(monitor::Monitor::new(data_dir));
            monitor::start(app.handle());
            // La fenêtre est créée masquée : affichée ici, sauf ouverture à la connexion
            monitor::show_at_launch(app.handle());
            Ok(())
        })
        // Avec la barre des menus, fermer la fenêtre la masque et retire Octopus du Dock
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let keep = app.try_state::<monitor::Monitor>().is_some_and(|m| m.menu_bar());
                if window.label() == "main" && keep {
                    api.prevent_close();
                    monitor::hide_to_menu_bar(app);
                }
            }
        })
        .on_menu_event(menu::on_event)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            menu::set_menu_language,
            monitor::commands::monitor_get,
            monitor::commands::monitor_set,
            monitor::commands::monitor_set_brew_excluded,
            monitor::commands::monitor_check_now,
            monitor::commands::monitor_acknowledge,
            monitor::commands::notifications_permission,
            monitor::commands::notifications_request,
            monitor::commands::notifications_test,
            monitor::commands::autostart_get,
            monitor::commands::autostart_set,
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
            commands::mole_touchid_status,
            commands::mole_completion_status,
            commands::mole_purge_paths_get,
            commands::mole_purge_paths_set,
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
            tools::commands::vt_key_saved,
            tools::commands::vt_key_set,
            tools::commands::vt_key_delete,
            tools::commands::vt_hash,
            tools::commands::vt_lookup,
            tools::commands::vt_upload,
            tools::commands::vt_cancel,
            tools::commands::vt_quotas,
            tools::commands::vt_analysis,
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
            tools::commands::toolchains_list,
            tools::commands::toolchains_remove,
            tools::commands::current_user,
            tools::commands::launch_items_list,
            tools::commands::launch_items_set_enabled,
            tools::commands::launch_items_trash,
            tools::commands::launch_items_plist,
            tools::commands::login_items_list,
            tools::commands::login_items_remove,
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
        .build(tauri::generate_context!())
        .expect("impossible de lancer Octopus")
        .run(|_app, _event| {
            // Clic sur l'icône du Dock alors que la fenêtre est masquée
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                monitor::show_main(_app);
            }
        });
}
