//! Octopus — prototypes de l'étape 0 de la migration vers Tauri.
//!
//! Chaque module vérifie un point dur identifié dans l'analyse :
//!   1. pty        : terminal intégré (PTY + xterm.js) à la place de SwiftTerm
//!   2. privileged : droits administrateur sans terminal (sudo + Touch ID, sinon osascript)
//!   3. icons      : icône d'une app en PNG via AppKit (objc2)
//!   4. info       : build universel et signature
//!   5. fda        : accès complet au disque hérité par les processus lancés

mod fda;
mod icons;
mod info;
mod privileged;
mod pty;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(pty::PtyState::default())
        .invoke_handler(tauri::generate_handler![
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            privileged::touch_id_status,
            privileged::privileged_run,
            icons::app_icon,
            info::build_info,
            fda::fda_check,
            fda::open_fda_settings,
        ])
        .run(tauri::generate_context!())
        .expect("impossible de lancer Octopus POC");
}
