//! Build universel et signature : ce que contient réellement l'app lancée.

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    /// Architecture du code en cours d'exécution (« aarch64 », « x86_64 »).
    running_arch: &'static str,
    /// Vrai si l'app tourne sous Rosetta.
    translated: bool,
    executable: String,
    /// `lipo -archs` de l'exécutable : « x86_64 arm64 » pour un build universel.
    archs: String,
    /// Paquet .app, s'il y en a un (absent en `tauri dev`).
    bundle: Option<String>,
    /// Lignes Authority / TeamIdentifier / Signature de `codesign -dv`.
    signature: String,
    macos_version: String,
}

fn output(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .map(|o| {
            let mut text = String::from_utf8_lossy(&o.stdout).into_owned();
            text.push_str(&String::from_utf8_lossy(&o.stderr));
            text.trim().to_string()
        })
        .unwrap_or_else(|e| e.to_string())
}

/// …/Octopus POC.app/Contents/MacOS/octopus-poc → …/Octopus POC.app
fn bundle_path(exe: &PathBuf) -> Option<PathBuf> {
    let bundle = exe.parent()?.parent()?.parent()?;
    (bundle.extension()? == "app").then(|| bundle.to_path_buf())
}

#[tauri::command]
pub fn build_info() -> BuildInfo {
    let exe = std::env::current_exe().unwrap_or_default();
    let exe_str = exe.to_string_lossy().into_owned();
    let bundle = bundle_path(&exe);
    let signed_target = bundle
        .as_ref()
        .map(|b| b.to_string_lossy().into_owned())
        .unwrap_or_else(|| exe_str.clone());
    let signature = output("/usr/bin/codesign", &["-dv", "--verbose=2", &signed_target])
        .lines()
        .filter(|l| {
            l.starts_with("Authority") || l.starts_with("TeamIdentifier") || l.starts_with("Signature")
                || l.starts_with("Identifier") || l.contains("not signed")
        })
        .collect::<Vec<_>>()
        .join("\n");
    BuildInfo {
        running_arch: std::env::consts::ARCH,
        translated: output("/usr/sbin/sysctl", &["-in", "sysctl.proc_translated"]) == "1",
        archs: output("/usr/bin/lipo", &["-archs", &exe_str]),
        executable: exe_str,
        bundle: bundle.map(|b| b.to_string_lossy().into_owned()),
        signature,
        macos_version: output("/usr/bin/sw_vers", &["-productVersion"]),
    }
}
