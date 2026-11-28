//! Icône d'une app (ou de n'importe quel fichier) en PNG, comme NSWorkspace.shared.icon(forFile:).
//!
//! La page reçoit une URL `data:image/png;base64,…` affichable directement dans une balise <img>.
//! Commande synchrone : Tauri l'exécute sur le fil principal, où AppKit est à l'aise.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppIcon {
    path: String,
    data_url: String,
    bytes: usize,
    /// Largeur réelle de l'image en pixels (2 × la taille en points, pour le Retina).
    pixels: i64,
    millis: u128,
}

#[tauri::command]
pub fn app_icon(path: String, size: f64) -> Result<AppIcon, String> {
    let start = std::time::Instant::now();
    if !std::path::Path::new(&path).exists() {
        return Err(format!("Introuvable : {path}"));
    }
    let (png, pixels) = macos::icon_png(&path, size).ok_or("AppKit n'a pas pu produire l'image")?;
    use base64::{engine::general_purpose::STANDARD, Engine};
    Ok(AppIcon {
        bytes: png.len(),
        pixels,
        data_url: format!("data:image/png;base64,{}", STANDARD.encode(&png)),
        path,
        millis: start.elapsed().as_millis(),
    })
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::rc::autoreleasepool;
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};

    /// NSImage → une seule image CGImage à la taille voulue → PNG.
    ///
    /// Passer par TIFFRepresentation embarquait toutes les tailles de l'icône (jusqu'à 1024 px) :
    /// 1 à 2 Mo et 300 à 500 ms par icône. Ici on ne rend que les pixels nécessaires.
    pub fn icon_png(path: &str, size: f64) -> Option<(Vec<u8>, i64)> {
        autoreleasepool(|_| {
            #[allow(unused_unsafe)]
            unsafe {
                let workspace = NSWorkspace::sharedWorkspace();
                let image = workspace.iconForFile(&NSString::from_str(path));
                // Retina : 2 pixels par point
                let pixels = size * 2.0;
                image.setSize(NSSize::new(pixels, pixels));
                let mut rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(pixels, pixels));
                let cg_image = image.CGImageForProposedRect_context_hints(&mut rect, None, None)?;
                let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &cg_image);
                let png = rep.representationUsingType_properties(
                    NSBitmapImageFileType::PNG,
                    &NSDictionary::new(),
                )?;
                Some((png.to_vec(), rep.pixelsWide() as i64))
            }
        })
    }
}

#[cfg(not(target_os = "macos"))]
mod macos {
    pub fn icon_png(_path: &str, _size: f64) -> Option<(Vec<u8>, i64)> {
        None
    }
}
