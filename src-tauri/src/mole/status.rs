//! Mesures de Mole : `mo status --json` (instantané), `mo status --watch` (flux NDJSON, un objet
//! JSON par ligne) et `mo history --json`.
//!
//! Le JSON de Mole est vérifié puis transmis tel quel : ses champs évoluent d'une version à
//! l'autre, la page les traite tous comme facultatifs (comme MoleModels.swift).

use crate::sys::process;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::thread;
use tauri::ipc::Channel;

/// Intervalle du flux, comme StatusStore.swift.
pub const WATCH_INTERVAL: &str = "2s";

/// Lance `mo <args>` sans terminal et renvoie sa sortie JSON.
pub fn json(mo: &str, args: &[&str]) -> Result<serde_json::Value, String> {
    let out = process::run(mo, args, &[("NO_COLOR", "1")]).map_err(|e| e.to_string())?;
    if !out.success {
        let detail = out.combined.trim();
        return Err(format!("mo {} a échoué{}", args.join(" "), if detail.is_empty() { String::new() } else { format!(" : {detail}") }));
    }
    serde_json::from_str(&out.stdout).map_err(|e| format!("Réponse de Mole illisible : {e}"))
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum StatusEvent {
    /// Une mesure complète (objet de `mo status --json`).
    Sample(serde_json::Value),
    /// Fin du flux sans qu'on l'ait demandée : mo s'est arrêté ou a planté.
    Ended,
}

#[derive(Default)]
pub struct StatusWatchers {
    children: Mutex<HashMap<u32, Child>>,
    next_id: AtomicU32,
}

impl StatusWatchers {
    /// Démarre `mo status --watch` ; chaque ligne lisible devient un événement.
    pub fn start(&self, mo: &str, on_event: Channel<StatusEvent>) -> Result<u32, String> {
        let mut child = Command::new(mo)
            .args(["status", "--watch", "--interval", WATCH_INTERVAL])
            .env("NO_COLOR", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Impossible de lancer mo status : {e}"))?;
        let stdout = child.stdout.take().ok_or("sortie de mo status indisponible")?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        self.children.lock().map_err(|e| e.to_string())?.insert(id, child);

        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                // Les lignes illisibles sont ignorées plutôt que d'interrompre le flux
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                    if on_event.send(StatusEvent::Sample(value)).is_err() {
                        break;
                    }
                }
            }
            let _ = on_event.send(StatusEvent::Ended);
        });
        Ok(id)
    }

    pub fn stop(&self, id: u32) {
        if let Ok(mut children) = self.children.lock() {
            if let Some(mut child) = children.remove(&id) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}
