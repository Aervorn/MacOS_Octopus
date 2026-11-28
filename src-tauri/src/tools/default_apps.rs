//! Apps par défaut (portage de DefaultAppsStore.swift), via Launch Services (NSWorkspace, UTType).
//! Les extensions ajoutées par l'utilisateur sont gardées par la page (réglages) et envoyées ici.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRef {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Identifiant UTType (« public.jpeg ») ou « scheme:http ».
    pub id: String,
    /// Nom donné par macOS (déjà dans la langue du système), ou clé à traduire pour les liens.
    pub title: String,
    pub title_is_key: bool,
    pub extensions: Vec<String>,
    /// Clé de traduction de la famille.
    pub family: &'static str,
    pub custom: bool,
    pub default_app: Option<AppRef>,
    pub candidates: Vec<AppRef>,
}

pub const LINKS: &str = "Liens";
pub const ADDED: &str = "Ajoutés";

pub const FAMILIES: [(&str, &[&str]); 6] = [
    ("Documents", &["pdf", "txt", "md", "rtf", "docx", "xlsx", "pptx", "odt", "csv", "epub"]),
    ("Images", &["jpg", "png", "heic", "gif", "webp", "svg", "tiff", "bmp", "psd"]),
    ("Audio", &["mp3", "m4a", "flac", "wav", "aac", "ogg"]),
    ("Vidéo", &["mp4", "mov", "mkv", "avi", "webm", "m4v"]),
    ("Code et configuration", &["swift", "py", "js", "ts", "json", "html", "css", "sh", "zsh", "yaml",
                                "toml", "xml", "plist", "log", "sql", "c", "go", "rs", "php", "rb", "conf", "env"]),
    ("Archives et images disque", &["zip", "7z", "rar", "gz", "tgz", "tar", "dmg", "iso"]),
];

/// Seuls ces schémas d'URL sont modifiables.
pub const SCHEMES: [(&str, &str); 2] = [("http", "Navigateur web"), ("mailto", "Messagerie")];

/// « .TOML » → « toml » ; refuse ce qui n'a pas la forme d'une extension.
pub fn normalize_extension(text: &str) -> Option<String> {
    let ext = text.trim().trim_matches('.').to_lowercase();
    (!ext.is_empty() && ext.len() <= 32 && ext.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then_some(ext)
}

/// Apps de /Applications d'abord, sans doublons, par nom.
pub fn sort_apps(apps: Vec<AppRef>) -> Vec<AppRef> {
    let mut seen = std::collections::HashSet::new();
    let mut apps: Vec<AppRef> = apps.into_iter().filter(|a| seen.insert(a.path.clone())).collect();
    let main = |a: &AppRef| a.path.starts_with("/Applications") || a.path.starts_with("/System/Applications");
    apps.sort_by(|a, b| main(b).cmp(&main(a)).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    apps
}

pub fn list(custom: &[String]) -> Vec<Entry> {
    let mut result: Vec<Entry> = SCHEMES.iter().map(|(s, title)| native::scheme_entry(s, title)).collect();
    let mut seen = std::collections::HashSet::new();
    let families = FAMILIES.iter().flat_map(|(f, exts)| exts.iter().map(move |e| (*f, e.to_string(), false)));
    let added = custom.iter().filter_map(|e| normalize_extension(e)).map(|e| (ADDED, e, true));
    for (family, ext, is_custom) in families.chain(added) {
        if let Some(entry) = native::type_entry(&ext, family, is_custom) {
            if seen.insert(entry.id.clone()) { result.push(entry); }
        }
    }
    result
}

/// Vérifie qu'une extension est connue de macOS.
pub fn known_extension(text: &str) -> Option<String> {
    let ext = normalize_extension(text)?;
    native::type_entry(&ext, ADDED, true).map(|_| ext)
}

#[derive(Debug, Clone, Serialize)]
pub struct Refusal {
    pub id: String,
    /// Message de macOS (dans la langue du système) et code d'erreur.
    pub reason: String,
}

/// Change l'app par défaut. Renvoie les refus (pour un lien, macOS demande confirmation et
/// l'utilisateur peut refuser).
pub fn set_default(app: &str, targets: &[String]) -> Result<Vec<Refusal>, String> {
    let path = std::path::Path::new(app);
    if !app.ends_with(".app") || !path.is_dir() { return Err(format!("{app} n'est pas une app.")); }
    let mut refused = Vec::new();
    for id in targets {
        let ok = match id.strip_prefix("scheme:") {
            Some(s) if SCHEMES.iter().any(|(k, _)| *k == s) => native::set_scheme(app, s),
            Some(_) => Err("Schéma non pris en charge.".into()),
            None => native::set_type(app, id),
        };
        if let Err(reason) = ok { refused.push(Refusal { id: id.clone(), reason }); }
    }
    Ok(refused)
}

#[cfg(target_os = "macos")]
mod native {
    use super::{sort_apps, AppRef, Entry, LINKS};
    use objc2::rc::{autoreleasepool, Retained};
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSArray, NSError, NSFileManager, NSString, NSURL};
    use objc2_uniform_type_identifiers::UTType;
    use std::sync::mpsc;
    use std::time::Duration;

    fn app_ref(url: &NSURL) -> Option<AppRef> {
        let path = url.path()?.to_string();
        let name = NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&path)).to_string();
        Some(AppRef { name: name.strip_suffix(".app").unwrap_or(&name).to_string(), path })
    }

    fn apps(urls: Retained<NSArray<NSURL>>) -> Vec<AppRef> {
        sort_apps(urls.to_vec().iter().filter_map(|u| app_ref(u)).collect())
    }

    #[allow(unused_unsafe)]
    pub fn type_entry(ext: &str, family: &'static str, custom: bool) -> Option<Entry> {
        autoreleasepool(|_| unsafe {
            let ty = UTType::typeWithFilenameExtension(&NSString::from_str(ext))?;
            let workspace = NSWorkspace::sharedWorkspace();
            let mut extensions: Vec<String> = ty.tags().objectForKey(&NSString::from_str("public.filename-extension"))
                .map(|a| a.to_vec().iter().map(|s| s.to_string()).collect()).unwrap_or_default();
            extensions.retain(|e| e != ext);
            extensions.insert(0, ext.to_string());
            // Type « dynamique » : aucune app installée ne le déclare, macOS ne lui donne pas de nom
            let title = if ty.isDynamic() { None } else { ty.localizedDescription().map(|d| d.to_string()) };
            Some(Entry {
                id: ty.identifier().to_string(),
                title: title.unwrap_or_else(|| ext.to_uppercase()),
                title_is_key: false,
                extensions,
                family,
                custom,
                default_app: workspace.URLForApplicationToOpenContentType(&ty).and_then(|u| app_ref(&u)),
                candidates: apps(workspace.URLsForApplicationsToOpenContentType(&ty)),
            })
        })
    }

    fn sample_url(scheme: &str) -> Option<Retained<NSURL>> {
        let text = if scheme == "mailto" { "mailto:test@example.com".to_string() } else { format!("{scheme}://example.com") };
        NSURL::URLWithString(&NSString::from_str(&text))
    }

    #[allow(unused_unsafe)]
    pub fn scheme_entry(scheme: &str, title: &str) -> Entry {
        autoreleasepool(|_| unsafe {
            let workspace = NSWorkspace::sharedWorkspace();
            let url = sample_url(scheme);
            Entry {
                id: format!("scheme:{scheme}"),
                title: title.to_string(),
                title_is_key: true,
                extensions: if scheme == "http" { vec!["http".into(), "https".into()] } else { vec![scheme.into()] },
                family: LINKS,
                custom: false,
                default_app: url.as_ref().and_then(|u| workspace.URLForApplicationToOpenURL(u)).and_then(|u| app_ref(&u)),
                candidates: url.map(|u| apps(workspace.URLsForApplicationsToOpenURL(&u))).unwrap_or_default(),
            }
        })
    }

    /// Attend la réponse de Launch Services. Pour un lien, macOS affiche une confirmation :
    /// on laisse deux minutes à l'utilisateur.
    fn wait(start: impl FnOnce(&block2::DynBlock<dyn Fn(*mut NSError)>), timeout: Duration) -> Result<(), String> {
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let block = block2::RcBlock::new(move |error: *mut NSError| {
            // SAFETY : pointeur nul ou NSError valide pendant l'appel, d'après la documentation d'AppKit
            let result = match unsafe { error.as_ref() } {
                None => Ok(()),
                Some(e) => Err(format!("{} ({} {})", e.localizedDescription(), e.domain(), e.code())),
            };
            let _ = tx.send(result);
        });
        start(&*block);
        rx.recv_timeout(timeout).unwrap_or_else(|_| Err("Pas de réponse de macOS.".into()))
    }

    #[allow(unused_unsafe)]
    pub fn set_type(app: &str, identifier: &str) -> Result<(), String> {
        let ty = UTType::typeWithIdentifier(&NSString::from_str(identifier)).ok_or("Type inconnu.")?;
        let app_url = NSURL::fileURLWithPath(&NSString::from_str(app));
        wait(|block| unsafe {
            NSWorkspace::sharedWorkspace().setDefaultApplicationAtURL_toOpenContentType_completionHandler(&app_url, &ty, Some(block))
        }, Duration::from_secs(20))
    }

    #[allow(unused_unsafe)]
    pub fn set_scheme(app: &str, scheme: &str) -> Result<(), String> {
        let app_url = NSURL::fileURLWithPath(&NSString::from_str(app));
        let scheme = NSString::from_str(scheme);
        wait(|block| unsafe {
            NSWorkspace::sharedWorkspace().setDefaultApplicationAtURL_toOpenURLsWithScheme_completionHandler(&app_url, &scheme, Some(block))
        }, Duration::from_secs(120))
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    use super::Entry;
    pub fn type_entry(_: &str, _: &'static str, _: bool) -> Option<Entry> { None }
    pub fn scheme_entry(scheme: &str, title: &str) -> Entry {
        Entry { id: format!("scheme:{scheme}"), title: title.into(), title_is_key: true, extensions: vec![], family: super::LINKS,
                custom: false, default_app: None, candidates: vec![] }
    }
    pub fn set_type(_: &str, _: &str) -> Result<(), String> { Err("macOS uniquement.".into()) }
    pub fn set_scheme(_: &str, _: &str) -> Result<(), String> { Err("macOS uniquement.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(normalize_extension(" .TOML "), Some("toml".into()));
        assert_eq!(normalize_extension("a/b"), None);
        assert_eq!(normalize_extension("..."), None);
        let sorted = sort_apps(vec![
            AppRef { path: "/Users/y/Apps/Zed.app".into(), name: "Zed".into() },
            AppRef { path: "/Applications/bbedit.app".into(), name: "bbedit".into() },
            AppRef { path: "/System/Applications/TextEdit.app".into(), name: "TextEdit".into() },
            AppRef { path: "/Applications/bbedit.app".into(), name: "bbedit".into() },
        ]);
        let names: Vec<&str> = sorted.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, ["bbedit", "TextEdit", "Zed"]);
        assert!(set_default("/etc/hosts", &[]).is_err());
    }
}
