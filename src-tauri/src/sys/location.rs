//! Autorisation de localisation. Depuis macOS 14, le nom du réseau Wi-Fi n'est donné qu'aux
//! apps autorisées à utiliser le service de localisation.
//!
//! La demande affiche la fenêtre d'autorisation de macOS (une fois). Si elle a déjà été
//! refusée, seuls les Réglages Système permettent de changer d'avis.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status { NotDetermined, Restricted, Denied, Authorized, Unavailable }

#[cfg(target_os = "macos")]
mod native {
    use super::Status;
    use objc2::rc::Retained;
    use objc2_core_location::{CLAuthorizationStatus, CLLocationManager};
    use std::cell::RefCell;

    thread_local! {
        // Le gestionnaire doit rester en vie pendant que la fenêtre de macOS est affichée
        static MANAGER: RefCell<Option<Retained<CLLocationManager>>> = const { RefCell::new(None) };
    }

    #[allow(deprecated)]
    pub fn status() -> Status {
        // SAFETY : lecture de l'état d'autorisation de l'app
        unsafe {
            if !CLLocationManager::locationServicesEnabled_class() { return Status::Unavailable; }
            match CLLocationManager::authorizationStatus_class() {
                CLAuthorizationStatus::NotDetermined => Status::NotDetermined,
                CLAuthorizationStatus::Restricted => Status::Restricted,
                CLAuthorizationStatus::Denied => Status::Denied,
                _ => Status::Authorized,
            }
        }
    }

    /// À appeler sur le fil principal.
    pub fn request() {
        MANAGER.with(|m| {
            let mut m = m.borrow_mut();
            // SAFETY : création et demande d'autorisation sur le fil principal
            let manager = m.get_or_insert_with(|| unsafe { CLLocationManager::new() });
            unsafe { manager.requestWhenInUseAuthorization() };
        });
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn status() -> super::Status { super::Status::Unavailable }
    pub fn request() {}
}

pub use native::{request, status};
