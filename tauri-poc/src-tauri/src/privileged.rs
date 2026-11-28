//! Droits administrateur sans terminal : portage de PrivilegedShell.swift.
//!
//! 1. Si Touch ID est activé pour sudo (pam_tid), on passe par `sudo` : macOS affiche Touch ID.
//! 2. Sinon, ou si sudo échoue pour une raison d'authentification, `osascript`
//!    (« do shell script … with administrator privileges ») : fenêtre de mot de passe de macOS.
//!
//! Le prototype ne lance que des commandes fixes, choisies côté Rust : la page ne peut pas
//! envoyer une commande arbitraire à exécuter en root.

use serde::Serialize;
use std::process::{Command, Stdio};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivilegedResult {
    /// « sudo » ou « osascript »
    method: String,
    output: String,
    /// Temps écoulé, autorisation comprise.
    millis: u128,
}

/// pam_tid déclaré pour sudo (macOS 14+ : /etc/pam.d/sudo_local ; avant : /etc/pam.d/sudo).
fn touch_id_enabled_for_sudo() -> bool {
    ["/etc/pam.d/sudo_local", "/etc/pam.d/sudo"].iter().any(|path| {
        std::fs::read_to_string(path)
            .map(|text| {
                text.lines().any(|line| {
                    let line = line.trim();
                    !line.starts_with('#') && line.contains("pam_tid.so")
                })
            })
            .unwrap_or(false)
    })
}

#[tauri::command]
pub fn touch_id_status() -> bool {
    touch_id_enabled_for_sudo()
}

fn is_sudo_authentication_error(output: &str) -> bool {
    const MARKERS: [&str; 7] = [
        "sudo: a terminal is required",
        "sudo: a password is required",
        "sudo: no tty present",
        "incorrect password attempt",
        "Sorry, try again",
        "sudo: unable to",
        "sudo: Authentication failed",
    ];
    MARKERS.iter().any(|m| output.contains(m))
}

/// Sortie standard et sortie d'erreur réunies, comme SystemCommand.swift.
fn run(program: &str, args: &[&str]) -> Result<(bool, String), String> {
    let out = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .env("LANG", "en_US.UTF-8")
        .env("LC_ALL", "en_US.UTF-8")
        .output()
        .map_err(|e| e.to_string())?;
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok((out.status.success(), text))
}

fn apple_script(command: &str) -> Result<String, String> {
    let escaped = command.replace('\\', "\\\\").replace('"', "\\\"");
    let source = format!(
        "do shell script \"{escaped}\" with administrator privileges without altering line endings"
    );
    let (ok, output) = run("/usr/bin/osascript", &["-e", &source])?;
    if ok {
        Ok(output)
    } else if output.contains("(-128)") {
        Err("Autorisation annulée.".into())
    } else {
        Err(output.trim().to_string())
    }
}

fn run_privileged(command: &str) -> Result<(String, String), String> {
    if touch_id_enabled_for_sudo() {
        let (ok, output) = run("/usr/bin/sudo", &["/bin/sh", "-c", command])?;
        if ok {
            return Ok(("sudo".into(), output));
        }
        if !is_sudo_authentication_error(&output) {
            return Err(output.trim().to_string());
        }
    }
    apple_script(command).map(|output| ("osascript".into(), output))
}

/// Test : qui suis-je une fois root ? Attendu : « 0 » et « root ».
/// Commande asynchrone : l'attente de l'autorisation ne bloque pas l'interface.
#[tauri::command]
pub async fn privileged_run() -> Result<PrivilegedResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let start = std::time::Instant::now();
        let (method, output) = run_privileged("/usr/bin/id -u; /usr/bin/whoami")?;
        Ok(PrivilegedResult { method, output, millis: start.elapsed().as_millis() })
    })
    .await
    .map_err(|e| e.to_string())?
}
