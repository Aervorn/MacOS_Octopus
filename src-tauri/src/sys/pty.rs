//! Terminal intégré : un vrai pseudo-terminal, validé par le prototype de l'étape 0.
//!
//! Les commandes passent par `zsh -l -c` pour retrouver le PATH de l'utilisateur. Les octets
//! partent vers xterm.js par un Channel, en base64 (un caractère UTF-8 coupé entre deux lectures
//! reste intact). Une seule session à la fois, comme dans l'app Swift.
//!
//! Seul le code Rust peut lancer une session (`spawn`) : la page ne fait qu'écrire, redimensionner
//! ou arrêter une session existante.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

/// Ce que le terminal envoie à la page.
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum PtyEvent {
    /// Octets lus sur le PTY, en base64.
    Output { data: String },
    /// Fin du processus. `signal` : tué par un signal (Ctrl-C → « Interrupt: 2 »), `code` vaut alors 1.
    Exit { code: Option<u32>, signal: Option<String> },
}

struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct PtyState {
    sessions: Mutex<HashMap<u32, Session>>,
    next_id: AtomicU32,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

impl PtyState {
    pub fn is_busy(&self) -> bool {
        self.sessions.lock().map(|s| !s.is_empty()).unwrap_or(false)
    }
}

/// Lance `command_line` dans un nouveau PTY et renvoie l'identifiant de la session.
pub fn spawn(app: &AppHandle, command_line: &str, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
    let state = app.state::<PtyState>();
    if state.is_busy() {
        return Err("Une commande est déjà en cours.".into());
    }
    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(err)?;

    let mut cmd = CommandBuilder::new("/bin/zsh");
    cmd.args(["-l", "-c", command_line]);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    if std::env::var_os("LANG").is_none() {
        cmd.env("LANG", "fr_FR.UTF-8");
    }
    if let Some(home) = std::env::var_os("HOME") {
        cmd.cwd(home);
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(err)?;
    // Le processus garde sa propre copie du côté esclave : sans ça, pas de fin de flux.
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;
    let killer = child.clone_killer();

    let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    state.sessions.lock().map_err(err)?.insert(id, Session { writer, master: pair.master, killer });

    let output = on_event.clone();
    let (reader_done, reader_finished) = mpsc::channel::<()>();
    thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let _ = output.send(PtyEvent::Output { data: B64.encode(&buf[..n]) });
                }
            }
        }
        let _ = reader_done.send(());
    });

    // Fin : on laisse la lecture vider le PTY (une seconde au plus, au cas où un processus
    // lancé par la commande garderait le PTY ouvert), puis on annonce le code de sortie.
    let app = app.clone();
    thread::spawn(move || {
        let status = child.wait().ok();
        let code = status.as_ref().map(|s| s.exit_code());
        let signal = status.as_ref().and_then(|s| s.signal().map(str::to_string));
        let _ = reader_finished.recv_timeout(Duration::from_secs(1));
        if let Ok(mut sessions) = app.state::<PtyState>().sessions.lock() {
            sessions.remove(&id);
        }
        let _ = on_event.send(PtyEvent::Exit { code, signal });
    });

    Ok(id)
}

/// Frappes au clavier (flèches, Entrée, Ctrl-C…) envoyées par xterm.js.
#[tauri::command]
pub fn pty_write(state: tauri::State<'_, PtyState>, id: u32, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().map_err(err)?;
    let session = sessions.get_mut(&id).ok_or("session terminée")?;
    session.writer.write_all(data.as_bytes()).map_err(err)?;
    session.writer.flush().map_err(err)
}

#[tauri::command]
pub fn pty_resize(state: tauri::State<'_, PtyState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(err)?;
    let session = sessions.get(&id).ok_or("session terminée")?;
    session.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(err)
}

#[tauri::command]
pub fn pty_kill(state: tauri::State<'_, PtyState>, id: u32) -> Result<(), String> {
    let mut sessions = state.sessions.lock().map_err(err)?;
    if let Some(session) = sessions.get_mut(&id) {
        session.killer.kill().map_err(err)?;
    }
    Ok(())
}
