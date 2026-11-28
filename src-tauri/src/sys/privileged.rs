//! Droits administrateur sans terminal (portage de PrivilegedShell.swift, validé à l'étape 0).
//!
//! 1. Touch ID activé pour sudo (pam_tid) : `sudo`, macOS affiche Touch ID.
//! 2. Sinon, ou si sudo échoue pour une raison d'authentification : `osascript`
//!    (« do shell script … with administrator privileges »), fenêtre de mot de passe de macOS.
//!
//! Les commandes sont toujours construites côté Rust, à partir de valeurs vérifiées
//! (numéro de processus, nom d'instantané…) : jamais reçues telles quelles de la page.

use super::process;

pub fn touch_id_enabled_for_sudo() -> bool {
    ["/etc/pam.d/sudo_local", "/etc/pam.d/sudo"].iter().any(|path| {
        std::fs::read_to_string(path)
            .map(|text| text.lines().any(|l| { let l = l.trim(); !l.starts_with('#') && l.contains("pam_tid.so") }))
            .unwrap_or(false)
    })
}

fn is_sudo_authentication_error(output: &str) -> bool {
    [
        "sudo: a terminal is required", "sudo: a password is required", "sudo: no tty present",
        "incorrect password attempt", "Sorry, try again", "sudo: unable to", "sudo: Authentication failed",
    ]
    .iter()
    .any(|m| output.contains(m))
}

fn apple_script(command: &str) -> Result<String, String> {
    let escaped = command.replace('\\', "\\\\").replace('"', "\\\"");
    let source = format!("do shell script \"{escaped}\" with administrator privileges without altering line endings");
    let out = process::run("/usr/bin/osascript", &["-e", &source], &[]).map_err(|e| e.to_string())?;
    if out.success {
        Ok(out.stdout)
    } else if out.combined.contains("(-128)") {
        Err("Autorisation annulée.".into())
    } else {
        Err(out.combined.trim().to_string())
    }
}

/// Lance `command` (une ligne de shell) avec les droits administrateur.
pub fn run(command: &str) -> Result<String, String> {
    if touch_id_enabled_for_sudo() {
        let out = process::run("/usr/bin/sudo", &["/bin/sh", "-c", command], &[]).map_err(|e| e.to_string())?;
        if out.success {
            return Ok(out.stdout);
        }
        if !is_sudo_authentication_error(&out.combined) {
            return Err(out.combined.trim().to_string());
        }
    }
    apple_script(command)
}
