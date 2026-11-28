//! Icônes en PNG (data URL) via AppKit : apps, fichiers, types de fichiers.
//! Gardées en cache : la même app revient dans beaucoup de listes.

use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Default)]
pub struct IconCache(pub Mutex<HashMap<String, Option<String>>>);

/// `source` : « file:<chemin> » ou « type:<identifiant UTType> » ; `pixels` : taille en pixels
/// (la page demande 2 × la taille affichée, pour le Retina).
pub fn data_url(source: &str, pixels: u32) -> Option<String> {
    let pixels = pixels.clamp(16, 512) as f64;
    let png = if let Some(path) = source.strip_prefix("file:") {
        // Lien résolu d'abord : sinon AppKit ajoute la petite flèche d'alias
        let path = std::fs::canonicalize(path).ok()?;
        native::file_png(&path.to_string_lossy(), pixels)?
    } else {
        native::type_png(source.strip_prefix("type:")?, pixels)?
    };
    use base64::{engine::general_purpose::STANDARD, Engine};
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

#[cfg(target_os = "macos")]
mod native {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSWorkspace};
    use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};
    use objc2_uniform_type_identifiers::UTType;

    /// NSImage → une seule image CGImage à la taille voulue → PNG (pas toutes les tailles de l'icône).
    #[allow(unused_unsafe)]
    fn png(image: Retained<NSImage>, pixels: f64) -> Option<Vec<u8>> {
        unsafe {
            image.setSize(NSSize::new(pixels, pixels));
            let mut rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(pixels, pixels));
            let cg = image.CGImageForProposedRect_context_hints(&mut rect, None, None)?;
            let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &cg);
            rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()).map(|d| d.to_vec())
        }
    }

    pub fn file_png(path: &str, pixels: f64) -> Option<Vec<u8>> {
        autoreleasepool(|_| png(NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path)), pixels))
    }

    pub fn type_png(identifier: &str, pixels: f64) -> Option<Vec<u8>> {
        autoreleasepool(|_| {
            let ty = UTType::typeWithIdentifier(&NSString::from_str(identifier))?;
            png(NSWorkspace::sharedWorkspace().iconForContentType(&ty), pixels)
        })
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn file_png(_: &str, _: f64) -> Option<Vec<u8>> { None }
    pub fn type_png(_: &str, _: f64) -> Option<Vec<u8>> { None }
}
