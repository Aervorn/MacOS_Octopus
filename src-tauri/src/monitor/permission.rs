//! Autorisation des notifications dans macOS (Réglages Système › Notifications).
//!
//! Le module de notifications de Tauri ne sait pas la lire : on interroge directement
//! UserNotifications. Hors d'une app empaquetée (`tauri dev`), l'API plante : « unknown ».

/// « notDetermined », « denied », « authorized » ou « unknown ». Bloquant (quelques ms).
pub fn status() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        macos::status()
    }
    #[cfg(not(target_os = "macos"))]
    "unknown"
}

/// Affiche la demande de macOS (une seule fois : ensuite, seuls les Réglages Système
/// permettent de changer d'avis), puis renvoie l'état obtenu. Bloquant.
pub fn request() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        macos::request()
    }
    #[cfg(not(target_os = "macos"))]
    "unknown"
}

#[cfg(target_os = "macos")]
mod macos {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSBundle, NSError};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNNotificationSettings, UNUserNotificationCenter,
    };
    use std::ptr::NonNull;
    use std::sync::mpsc;
    use std::time::Duration;

    fn inside_app_bundle() -> bool {
        let bundle = NSBundle::mainBundle();
        bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
    }

    pub fn status() -> &'static str {
        if !inside_app_bundle() {
            return "unknown";
        }
        let (sender, receiver) = mpsc::channel();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY : macOS passe des réglages valides pendant l'appel
            #[allow(unused_unsafe)]
            let status = unsafe { settings.as_ref().authorizationStatus() };
            let _ = sender.send(status);
        });
        // SAFETY : le bloc ne capture qu'un émetteur de canal (utilisable depuis n'importe quel fil)
        #[allow(unused_unsafe)]
        let _ = unsafe {
            UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&block)
        };
        match receiver.recv_timeout(Duration::from_secs(5)) {
            Ok(status) if status == UNAuthorizationStatus::NotDetermined => "notDetermined",
            Ok(status) if status == UNAuthorizationStatus::Denied => "denied",
            Ok(_) => "authorized",
            Err(_) => "unknown",
        }
    }

    pub fn request() -> &'static str {
        if !inside_app_bundle() {
            return "unknown";
        }
        let (sender, receiver) = mpsc::channel();
        let block = RcBlock::new(move |_granted: Bool, _error: *mut NSError| {
            let _ = sender.send(());
        });
        let options = UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge;
        // SAFETY : idem, le bloc n'envoie qu'un signal sur le canal
        #[allow(unused_unsafe)]
        let _ = unsafe {
            UNUserNotificationCenter::currentNotificationCenter()
                .requestAuthorizationWithOptions_completionHandler(options, &block)
        };
        // L'utilisateur répond à la demande de macOS : on lui laisse le temps
        let _ = receiver.recv_timeout(Duration::from_secs(120));
        status()
    }
}
