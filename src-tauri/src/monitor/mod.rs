//! Surveillance en arrière-plan : mises à jour Homebrew et Mole, espace disque, sécurité,
//! nettoyage, nouveaux éléments de démarrage, mises à jour de macOS.
//!
//! Tout tourne côté Rust, même fenêtre fermée quand Octopus ne vit plus que dans la barre des
//! menus. Chaque vérification a sa fréquence ; une notification ne part que s'il y a du nouveau
//! (empreinte différente de la dernière notifiée), et attend la fin des heures calmes.

mod checks;
pub mod commands;
mod permission;
pub mod settings;
mod texts;

use settings::{Finding, Settings, Stored, CHECKS};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::image::Image;
use tauri::menu::{Menu, MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "octopus";
/// Argument passé par l'ouverture à la connexion : démarrer sans fenêtre.
pub const BACKGROUND_ARG: &str = "--background";

pub struct Monitor {
    data_dir: PathBuf,
    stored: Mutex<Stored>,
    /// Une seule passe de vérifications à la fois.
    busy: AtomicBool,
    next_notification: AtomicI32,
    /// Outil à ouvrir pour chaque notification envoyée.
    targets: Mutex<HashMap<i32, String>>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl Monitor {
    pub fn new(data_dir: PathBuf) -> Self {
        let stored = settings::load(&data_dir);
        Monitor {
            data_dir,
            stored: Mutex::new(stored),
            busy: AtomicBool::new(false),
            next_notification: AtomicI32::new(0),
            targets: Mutex::new(HashMap::new()),
        }
    }

    fn read<T>(&self, f: impl FnOnce(&Stored) -> T) -> T {
        let stored = self.stored.lock().unwrap_or_else(|e| e.into_inner());
        f(&stored)
    }

    /// Modifie l'état puis l'enregistre.
    fn update<T>(&self, f: impl FnOnce(&mut Stored) -> T) -> T {
        let mut stored = self.stored.lock().unwrap_or_else(|e| e.into_inner());
        let result = f(&mut stored);
        settings::save(&self.data_dir, &stored);
        result
    }

    pub fn settings(&self) -> Settings {
        self.read(|s| s.settings.clone())
    }

    fn language(&self) -> String {
        self.read(|s| if s.runtime.language.is_empty() { "fr".into() } else { s.runtime.language.clone() })
    }

    pub fn menu_bar(&self) -> bool {
        self.read(|s| s.settings.menu_bar)
    }

    pub fn is_busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    /// Résultats en cours, dans l'ordre des vérifications (seulement celles qui sont actives).
    pub fn findings(&self) -> Vec<Finding> {
        self.read(|s| {
            CHECKS
                .iter()
                .filter(|(id, _)| s.settings.check(id).is_some())
                .filter_map(|(id, _)| s.runtime.findings.get(*id).cloned())
                .collect()
        })
    }
}

/// Au lancement : icône de la barre des menus, clics sur les notifications, boucle de surveillance.
pub fn start(app: &AppHandle) {
    if let Err(e) = setup_tray(app) {
        eprintln!("barre des menus : {e}");
    }
    listen_notifications(app);
    let app = app.clone();
    std::thread::spawn(move || {
        // Laisse Octopus finir de démarrer avant les premières commandes
        std::thread::sleep(Duration::from_secs(20));
        loop {
            run_checks(&app, false);
            deliver(&app);
            std::thread::sleep(Duration::from_secs(60));
        }
    });
}

/// Lance les vérifications dues (toutes les vérifications actives si `force`).
pub fn run_checks(app: &AppHandle, force: bool) {
    let monitor = app.state::<Monitor>();
    if monitor.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let settings = monitor.settings();
    let last_run = monitor.read(|s| s.runtime.last_run.clone());
    let due: Vec<&str> = CHECKS
        .iter()
        .filter_map(|(id, _)| {
            let check = settings.check(id)?;
            let last = last_run.get(*id).copied().unwrap_or(0);
            (force || now().saturating_sub(last) >= u64::from(check.every_hours) * 3600).then_some(*id)
        })
        .collect();

    if !due.is_empty() {
        notify_page(app);
        refresh_tray(app);
    }
    for id in due {
        // Les commandes peuvent durer : on travaille sur une copie, sans bloquer l'état
        let mut runtime = monitor.read(|s| s.runtime.clone());
        let result = checks::run(id, &settings, &mut runtime);
        monitor.update(|s| {
            s.runtime.last_run.insert(id.into(), now());
            if id == "launchItems" {
                s.runtime.launch_baseline = runtime.launch_baseline.clone();
            }
            match result {
                Ok(Some(finding)) => {
                    s.runtime.findings.insert(id.into(), finding);
                }
                Ok(None) => {
                    s.runtime.findings.remove(id);
                    // Si le problème revient plus tard, on préviendra de nouveau
                    s.runtime.notified.remove(id);
                }
                Err(e) => eprintln!("surveillance ({id}) : {e}"),
            }
        });
        notify_page(app);
        refresh_tray(app);
    }
    // Vérifications désactivées depuis : leurs résultats n'ont plus lieu d'être
    monitor.update(|s| {
        let settings = s.settings.clone();
        s.runtime.findings.retain(|id, _| settings.check(id).is_some());
    });
    monitor.busy.store(false, Ordering::SeqCst);
    notify_page(app);
    refresh_tray(app);
}

/// L'outil Homebrew vient de lire `brew outdated` (ou les exclusions ont changé) : le résultat
/// de la surveillance suit, pour que le menu ne montre pas des mises à jour déjà faites. Ce que
/// la page affiche est tenu pour vu : pas de notification pour cette liste.
pub fn sync_homebrew(app: &AppHandle, outdated: &[crate::tools::homebrew::Outdated]) {
    let monitor = app.state::<Monitor>();
    if monitor.settings().check("homebrew").is_none() {
        return;
    }
    monitor.update(|s| {
        match checks::homebrew_finding(outdated.to_vec(), &s.runtime.brew_excluded) {
            Some(finding) => {
                s.runtime.notified.insert("homebrew".into(), finding.fingerprint.clone());
                s.runtime.findings.insert("homebrew".into(), finding);
            }
            None => {
                s.runtime.findings.remove("homebrew");
                s.runtime.notified.remove("homebrew");
            }
        }
    });
    notify_page(app);
    refresh_tray(app);
}

/// Lance une passe complète sur un fil à part (menu « Vérifier maintenant », réglages).
pub fn check_now(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        run_checks(&app, true);
        deliver(&app);
    });
}

/// Heure locale dans la plage calme ? (22 h → 8 h passe par minuit)
fn quiet_now(settings: &Settings) -> bool {
    use chrono::Timelike;
    if !settings.quiet_hours || settings.quiet_start == settings.quiet_end {
        return false;
    }
    in_range(chrono::Local::now().hour() as u8, settings.quiet_start, settings.quiet_end)
}

fn in_range(hour: u8, start: u8, end: u8) -> bool {
    if start < end {
        (start..end).contains(&hour)
    } else {
        hour >= start || hour < end
    }
}

/// La fenêtre est devant l'utilisateur : inutile de le prévenir.
fn window_in_front(app: &AppHandle) -> bool {
    app.get_webview_window("main").is_some_and(|w| {
        w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) && !w.is_minimized().unwrap_or(false)
    })
}

/// Envoie les notifications en attente (nouveautés pas encore signalées), hors heures calmes.
pub fn deliver(app: &AppHandle) {
    let monitor = app.state::<Monitor>();
    let settings = monitor.settings();
    if quiet_now(&settings) {
        return;
    }
    let language = monitor.language();
    let pending: Vec<Finding> = monitor.read(|s| {
        s.runtime
            .findings
            .values()
            .filter(|f| s.settings.check(&f.check).is_some())
            .filter(|f| s.runtime.notified.get(&f.check) != Some(&f.fingerprint))
            .cloned()
            .collect()
    });
    if pending.is_empty() {
        return;
    }
    let in_front = window_in_front(app);
    for finding in &pending {
        // Fenêtre au premier plan : le menu et la page suffisent
        if !in_front {
            let (title, body) = texts::notification(finding, &language);
            show_notification(app, &title, &body, Some(finding.target.clone()));
        }
    }
    monitor.update(|s| {
        for finding in &pending {
            s.runtime.notified.insert(finding.check.clone(), finding.fingerprint.clone());
        }
    });
}

fn show_notification(app: &AppHandle, title: &str, body: &str, target: Option<String>) {
    let monitor = app.state::<Monitor>();
    let id = monitor.next_notification.fetch_add(1, Ordering::Relaxed) + 1;
    if let Some(target) = target {
        if let Ok(mut targets) = monitor.targets.lock() {
            if targets.len() > 200 {
                targets.clear();
            }
            targets.insert(id, target);
        }
    }
    if let Err(e) = app.notification().builder().id(id).title(title).body(body).show() {
        eprintln!("notification : {e}");
    }
}

/// Notification d'essai (réglages).
pub fn test_notification(app: &AppHandle) {
    let labels = texts::tray(&app.state::<Monitor>().language());
    show_notification(app, labels.test_title, labels.test_body, None);
}

/// Un clic sur une notification ouvre Octopus sur l'outil concerné.
fn listen_notifications(app: &AppHandle) {
    let handle = app.clone();
    let registered = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" {
            return;
        }
        let target = performed
            .notification()
            .map(|n| n.id())
            .and_then(|id| handle.state::<Monitor>().targets.lock().ok().and_then(|mut t| t.remove(&id)));
        open_tool(&handle, target);
    });
    if let Err(e) = registered {
        eprintln!("notifications : {e}");
    }
}

/// Montre la fenêtre et, si demandé, l'outil concerné.
fn open_tool(app: &AppHandle, target: Option<String>) {
    show_main(app);
    if let Some(target) = target {
        let _ = app.emit("open-tool", target);
    }
}

/// Résultats et état pour la page (réglages, accueil).
fn notify_page(app: &AppHandle) {
    let monitor = app.state::<Monitor>();
    let _ = app.emit("monitor-changed", commands::MonitorInfo::of(&monitor));
}

// ---- Fenêtre, Dock et barre des menus ----

/// Fait réapparaître la fenêtre principale, avec l'icône du Dock.
pub fn show_main(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Masque la fenêtre et retire Octopus du Dock : il ne reste que l'icône de la barre des menus.
pub fn hide_to_menu_bar(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let monitor = app.state::<Monitor>();
    let language = monitor.language();
    let labels = texts::tray(&language);
    let findings = monitor.findings();
    let mut menu = MenuBuilder::new(app);
    if monitor.is_busy() {
        menu = menu.item(&MenuItem::with_id(app, "tray_busy", labels.checking, false, None::<&str>)?);
    }
    if findings.is_empty() {
        if !monitor.is_busy() {
            menu = menu.item(&MenuItem::with_id(app, "tray_none", labels.all_good, false, None::<&str>)?);
        }
    } else {
        for finding in &findings {
            let line = texts::menu_line(finding, &language);
            menu = menu.item(&MenuItem::with_id(app, format!("open:{}", finding.check), line, true, None::<&str>)?);
        }
    }
    menu.separator()
        .item(&MenuItem::with_id(app, "tray_check", labels.check_now, !monitor.is_busy(), None::<&str>)?)
        .item(&MenuItem::with_id(app, "tray_open", labels.open, true, None::<&str>)?)
        .separator()
        .item(&MenuItem::with_id(app, "tray_quit", labels.quit, true, None::<&str>)?)
        .build()
}

/// Paquets Homebrew montrés au clic gauche.
const BREW_MENU_MAX: usize = 5;

/// Menu du clic gauche : les mises à jour Homebrew disponibles (5 au plus).
fn brew_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let monitor = app.state::<Monitor>();
    let language = monitor.language();
    let labels = texts::tray(&language);
    let mut menu = MenuBuilder::new(app);
    if monitor.settings().check("homebrew").is_none() {
        menu = menu.item(&MenuItem::with_id(app, "brew_off", labels.brew_off, false, None::<&str>)?);
    } else {
        let finding = monitor.read(|s| s.runtime.findings.get("homebrew").cloned());
        match finding {
            Some(f) if !f.items.is_empty() => {
                menu = menu.item(&MenuItem::with_id(app, "brew_header", texts::brew_header(f.count, &language), false, None::<&str>)?);
                for (i, name) in f.items.iter().take(BREW_MENU_MAX).enumerate() {
                    let line = texts::brew_line(name, f.details.get(i));
                    menu = menu.item(&MenuItem::with_id(app, format!("brew_item:{i}"), line, true, None::<&str>)?);
                }
                if f.items.len() > BREW_MENU_MAX {
                    let more = texts::brew_more(f.items.len() - BREW_MENU_MAX, &language);
                    menu = menu.item(&MenuItem::with_id(app, "brew_more", more, true, None::<&str>)?);
                }
            }
            _ => {
                let text = if monitor.is_busy() { labels.checking } else { labels.brew_none };
                menu = menu.item(&MenuItem::with_id(app, "brew_none", text, false, None::<&str>)?);
            }
        }
    }
    menu.separator().item(&MenuItem::with_id(app, "brew_open", labels.brew_open, true, None::<&str>)?).build()
}

/// Délai du double-clic réglé dans macOS (Réglages Système › Souris / Trackpad).
fn double_click_interval() -> Duration {
    #[cfg(target_os = "macos")]
    {
        let seconds = objc2_app_kit::NSEvent::doubleClickInterval();
        if seconds.is_finite() && seconds > 0.05 && seconds < 2.0 {
            return Duration::from_secs_f64(seconds);
        }
    }
    Duration::from_millis(400)
}

/// Dernier clic gauche relâché sur l'icône, pour reconnaître le double-clic
/// (tray-icon ne signale pas les doubles-clics sur macOS).
static LAST_LEFT_CLICK: Mutex<Option<Instant>> = Mutex::new(None);
/// Change à chaque clic : le menu d'un simple clic n'apparaît que si aucun clic n'a suivi.
static CLICK_GENERATION: AtomicU64 = AtomicU64::new(0);

/// Double-clic : ouvre Octopus. Simple clic : menu des mises à jour Homebrew, une fois passé le
/// délai du double-clic. Le clic droit garde le menu complet (géré par tray-icon).
fn on_tray_event(tray: &TrayIcon, event: TrayIconEvent) {
    let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event else { return };
    let interval = double_click_interval();
    let now = Instant::now();
    let double = {
        let mut last = LAST_LEFT_CLICK.lock().unwrap_or_else(|e| e.into_inner());
        let double = last.is_some_and(|t| now.duration_since(t) <= interval);
        *last = if double { None } else { Some(now) };
        double
    };
    let generation = CLICK_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if double {
        show_main(tray.app_handle());
        return;
    }
    let tray = tray.clone();
    std::thread::spawn(move || {
        std::thread::sleep(interval);
        if CLICK_GENERATION.load(Ordering::SeqCst) == generation {
            show_brew_menu(&tray);
        }
    });
}

/// Affiche le menu Homebrew sous l'icône, puis remet le menu complet (celui du clic droit).
/// Appelé hors du fil principal : `show_menu` y tourne et ne rend la main qu'à la fermeture.
fn show_brew_menu(tray: &TrayIcon) {
    let app = tray.app_handle();
    let Ok(menu) = brew_menu(app) else { return };
    if tray.set_menu(Some(menu)).is_ok() {
        let _ = tray.with_inner_tray_icon(|inner| inner.show_menu());
    }
    if let Ok(menu) = tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(include_bytes!("../../icons/tray.png"))?)
        // Image « modèle » : macOS la colore selon la barre des menus (claire ou sombre)
        .icon_as_template(true)
        .tooltip("Octopus")
        .menu(&tray_menu(app)?)
        // Clic gauche : menu Homebrew (on_tray_event) ; clic droit : ce menu complet
        .show_menu_on_left_click(false)
        .on_tray_icon_event(on_tray_event)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "tray_open" => show_main(app),
                "brew_open" | "brew_more" => open_tool(app, Some("homebrew".into())),
                _ if id.starts_with("brew_item:") => open_tool(app, Some("homebrew".into())),
                "tray_check" => check_now(app),
                "tray_quit" => app.exit(0),
                _ => {
                    if let Some(check) = id.strip_prefix("open:") {
                        let target = app.state::<Monitor>().read(|s| s.runtime.findings.get(check).map(|f| f.target.clone()));
                        open_tool(app, target);
                    }
                }
            }
        })
        .build(app)?;
    // Résultats gardés du lancement précédent : le nombre s'affiche tout de suite
    let _ = tray.set_title(brew_badge(&app.state::<Monitor>()));
    tray.set_visible(app.state::<Monitor>().menu_bar())
}

/// Nombre de mises à jour Homebrew disponibles, affiché à droite de l'icône (rien s'il n'y en a
/// pas, ou si la vérification Homebrew est désactivée).
fn brew_badge(monitor: &Monitor) -> Option<String> {
    monitor.settings().check("homebrew")?;
    monitor.read(|s| s.runtime.findings.get("homebrew").map(|f| f.count)).filter(|&n| n > 0).map(|n| n.to_string())
}

/// Menu, nombre de mises à jour Homebrew et visibilité de l'icône à jour (résultats, langue, réglage).
pub fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    if let Ok(menu) = tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let monitor = app.state::<Monitor>();
    let _ = tray.set_title(brew_badge(&monitor));
    let _ = tray.set_visible(monitor.menu_bar());
}

/// Langue de l'interface : notifications et menu de l'icône suivent.
pub fn set_language(app: &AppHandle, language: &str) {
    let language = if language.starts_with("en") { "en" } else { "fr" };
    let changed = app.state::<Monitor>().update(|s| {
        let changed = s.runtime.language != language;
        s.runtime.language = language.into();
        changed
    });
    if changed {
        refresh_tray(app);
    }
}

/// Au démarrage : fenêtre visible, sauf ouverture à la connexion avec la barre des menus.
pub fn show_at_launch(app: &AppHandle) {
    let background = std::env::args().any(|a| a == BACKGROUND_ARG);
    if background && app.state::<Monitor>().menu_bar() {
        #[cfg(target_os = "macos")]
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    } else {
        show_main(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_cross_midnight() {
        assert!(in_range(23, 22, 8) && in_range(3, 22, 8));
        assert!(!in_range(8, 22, 8) && !in_range(15, 22, 8));
        assert!(in_range(13, 12, 14) && !in_range(14, 12, 14));
    }
}
