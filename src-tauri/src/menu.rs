//! Menu de l'app macOS, dans la langue de l'interface.
//!
//! Construit de zéro : « À propos d'Octopus » ouvre la fenêtre de l'interface (reprise de la
//! version Swift) au lieu du panneau standard, et « Réglages… » (⌘,) ouvre les réglages.
//! La page appelle `set_menu_language` au lancement et à chaque changement de langue.

use tauri::menu::{Menu, MenuBuilder, MenuEvent, MenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Runtime};

struct Labels {
    about: &'static str,
    settings: &'static str,
    services: &'static str,
    hide: &'static str,
    hide_others: &'static str,
    show_all: &'static str,
    quit: &'static str,
    edit: &'static str,
    undo: &'static str,
    redo: &'static str,
    cut: &'static str,
    copy: &'static str,
    paste: &'static str,
    select_all: &'static str,
    view: &'static str,
    fullscreen: &'static str,
    window: &'static str,
    minimize: &'static str,
    zoom: &'static str,
    close: &'static str,
}

fn labels(language: &str) -> Labels {
    if language.starts_with("fr") {
        Labels {
            about: "À propos d'Octopus",
            settings: "Réglages…",
            services: "Services",
            hide: "Masquer Octopus",
            hide_others: "Masquer les autres",
            show_all: "Tout afficher",
            quit: "Quitter Octopus",
            edit: "Édition",
            undo: "Annuler",
            redo: "Rétablir",
            cut: "Couper",
            copy: "Copier",
            paste: "Coller",
            select_all: "Tout sélectionner",
            view: "Présentation",
            fullscreen: "Passer en mode plein écran",
            window: "Fenêtre",
            minimize: "Placer dans le Dock",
            zoom: "Zoom",
            close: "Fermer la fenêtre",
        }
    } else {
        Labels {
            about: "About Octopus",
            settings: "Settings…",
            services: "Services",
            hide: "Hide Octopus",
            hide_others: "Hide Others",
            show_all: "Show All",
            quit: "Quit Octopus",
            edit: "Edit",
            undo: "Undo",
            redo: "Redo",
            cut: "Cut",
            copy: "Copy",
            paste: "Paste",
            select_all: "Select All",
            view: "View",
            fullscreen: "Enter Full Screen",
            window: "Window",
            minimize: "Minimize",
            zoom: "Zoom",
            close: "Close Window",
        }
    }
}

fn build<R: Runtime>(app: &AppHandle<R>, language: &str) -> tauri::Result<Menu<R>> {
    let l = labels(language);
    let about = MenuItem::with_id(app, "about", l.about, true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", l.settings, true, Some("CmdOrCtrl+,"))?;
    let app_menu = SubmenuBuilder::new(app, "Octopus")
        .item(&about)
        .separator()
        .item(&settings)
        .separator()
        .services_with_text(l.services)
        .separator()
        .hide_with_text(l.hide)
        .hide_others_with_text(l.hide_others)
        .show_all_with_text(l.show_all)
        .separator()
        .quit_with_text(l.quit)
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, l.edit)
        .undo_with_text(l.undo)
        .redo_with_text(l.redo)
        .separator()
        .cut_with_text(l.cut)
        .copy_with_text(l.copy)
        .paste_with_text(l.paste)
        .select_all_with_text(l.select_all)
        .build()?;
    let view_menu = SubmenuBuilder::new(app, l.view).fullscreen_with_text(l.fullscreen).build()?;
    let window_menu = SubmenuBuilder::new(app, l.window)
        .minimize_with_text(l.minimize)
        .maximize_with_text(l.zoom)
        .separator()
        .close_window_with_text(l.close)
        .build()?;
    MenuBuilder::new(app).items(&[&app_menu, &edit_menu, &view_menu, &window_menu]).build()
}

/// Pose le menu (au lancement, puis à chaque changement de langue).
pub fn install<R: Runtime>(app: &AppHandle<R>, language: &str) -> tauri::Result<()> {
    app.set_menu(build(app, language)?)?;
    Ok(())
}

/// Les éléments propres à Octopus sont transmis à la page, qui ouvre la bonne vue.
pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        "about" => {
            let _ = app.emit("menu-about", ());
        }
        "settings" => {
            let _ = app.emit("menu-settings", ());
        }
        _ => {}
    }
}

/// Langue choisie dans les réglages (« fr » ou « en ») : le menu suit.
#[tauri::command]
pub fn set_menu_language(app: AppHandle, language: String) -> Result<(), String> {
    // Les notifications et le menu de la barre des menus suivent aussi
    crate::monitor::set_language(&app, &language);
    install(&app, &language).map_err(|e| e.to_string())
}
