//! Commandes Tauri de l'explorateur de disque.

use super::scanner::{self, Item, Node, Progress, TreeView};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

struct Scan {
    id: u32,
    root_path: PathBuf,
    tree: Node,
}

#[derive(Default)]
pub struct DiskState {
    scan: Mutex<Option<Scan>>,
    progress: Mutex<Option<Arc<Progress>>>,
    next_id: Mutex<u32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    files: u64,
    bytes: u64,
    current: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    id: u32,
    root_path: String,
    size: u64,
    files: u64,
    partial: bool,
    cancelled: bool,
    duration_ms: u128,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lists {
    largest: Vec<Item>,
    old: Vec<Item>,
    artifacts: Vec<Item>,
    artifacts_size: u64,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

/// Analyse `path` (« ~ » ou absent : dossier personnel ; « / » : tout le Mac).
/// La progression arrive environ cinq fois par seconde.
#[tauri::command]
pub async fn disk_scan(state: State<'_, DiskState>, path: Option<String>, on_progress: Channel<ScanProgress>) -> Result<ScanSummary, String> {
    let root = match path.as_deref() {
        None | Some("~") | Some("") => home(),
        Some(p) => PathBuf::from(p),
    };
    if !root.is_dir() {
        return Err(format!("Dossier introuvable : {}", root.display()));
    }
    let progress = Arc::new(Progress::default());
    *state.progress.lock().map_err(|e| e.to_string())? = Some(progress.clone());

    // Envoi régulier de la progression pendant l'analyse
    let ticker = progress.clone();
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let done_ticker = done.clone();
    std::thread::spawn(move || {
        while !done_ticker.load(Ordering::Relaxed) {
            let current = ticker.current.lock().map(|c| c.clone()).unwrap_or_default();
            let _ = on_progress.send(ScanProgress {
                files: ticker.files.load(Ordering::Relaxed),
                bytes: ticker.bytes.load(Ordering::Relaxed),
                current,
            });
            std::thread::sleep(Duration::from_millis(200));
        }
    });

    let started = Instant::now();
    let scan_root = root.clone();
    let scan_progress = progress.clone();
    let tree = tauri::async_runtime::spawn_blocking(move || scanner::scan(&scan_root, &scan_progress))
        .await
        .map_err(|e| e.to_string());
    done.store(true, Ordering::Relaxed);
    let tree = tree?;
    let cancelled = progress.cancelled.load(Ordering::Relaxed);

    let id = {
        let mut next = state.next_id.lock().map_err(|e| e.to_string())?;
        *next += 1;
        *next
    };
    let summary = ScanSummary {
        id,
        root_path: root.to_string_lossy().into_owned(),
        size: tree.size,
        files: tree.files,
        partial: tree.partial,
        cancelled,
        duration_ms: started.elapsed().as_millis(),
    };
    *state.scan.lock().map_err(|e| e.to_string())? = Some(Scan { id, root_path: root, tree });
    Ok(summary)
}

#[tauri::command]
pub fn disk_cancel(state: State<'_, DiskState>) {
    if let Ok(Some(progress)) = state.progress.lock().map(|p| p.clone()) {
        progress.cancelled.store(true, Ordering::Relaxed);
    }
}

fn with_scan<T>(state: &DiskState, scan_id: u32, f: impl FnOnce(&Scan) -> Option<T>) -> Result<T, String> {
    let guard = state.scan.lock().map_err(|e| e.to_string())?;
    let scan = guard.as_ref().filter(|s| s.id == scan_id).ok_or("Analyse expirée : relance-la.")?;
    f(scan).ok_or_else(|| "Élément introuvable dans l'analyse.".into())
}

/// Un nœud et ses enfants sur `depth` niveaux (2 pour les anneaux et les rectangles).
#[tauri::command]
pub fn disk_tree(state: State<'_, DiskState>, scan_id: u32, node_id: String, depth: u32) -> Result<TreeView, String> {
    with_scan(&state, scan_id, |s| scanner::view(&s.tree, &s.root_path, &node_id, depth.min(4)))
}

/// Listes du panneau de droite pour le dossier affiché.
#[tauri::command]
pub fn disk_lists(state: State<'_, DiskState>, scan_id: u32, node_id: String) -> Result<Lists, String> {
    let year_ago = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64 - 365 * 86_400)
        .unwrap_or(0);
    with_scan(&state, scan_id, |s| {
        let artifacts = scanner::artifacts(&s.tree, &s.root_path, &node_id);
        Some(Lists {
            largest: scanner::largest_files(&s.tree, &s.root_path, &node_id, 6),
            old: scanner::old_and_big(&s.tree, &s.root_path, &node_id, year_ago, 1_000_000_000, 6),
            artifacts_size: artifacts.iter().map(|a| a.size).sum(),
            artifacts: artifacts.into_iter().take(6).collect(),
        })
    })
}

/// Met un élément de l'analyse à la Corbeille. Le chemin est déduit de l'analyse (jamais reçu de
/// la page) ; la racine analysée et le dossier personnel lui-même sont refusés.
#[tauri::command]
pub async fn disk_trash(state: State<'_, DiskState>, scan_id: u32, node_id: String) -> Result<(), String> {
    if node_id.is_empty() || node_id.contains('#') {
        return Err("Cet élément ne peut pas être mis à la Corbeille.".into());
    }
    let path = with_scan(&state, scan_id, |s| scanner::path_of(&s.root_path, &s.tree, &node_id))?;
    let protected = [home(), PathBuf::from("/"), PathBuf::from("/System"), PathBuf::from("/Applications"), PathBuf::from("/Users"), PathBuf::from("/Library")];
    if protected.contains(&path) {
        return Err(format!("{} est protégé.", path.display()));
    }
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || super::trash::move_to_trash(&target))
        .await
        .map_err(|e| e.to_string())??;

    // L'analyse en mémoire est mise à jour : la page n'a pas besoin de tout relancer
    let mut guard = state.scan.lock().map_err(|e| e.to_string())?;
    if let Some(scan) = guard.as_mut().filter(|s| s.id == scan_id) {
        scanner::remove(&mut scan.tree, &node_id);
    }
    Ok(())
}
