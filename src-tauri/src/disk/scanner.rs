//! Scanner de disque : parcourt tout un dossier en parallèle et garde l'arborescence en mémoire,
//! pour que la page puisse zoomer d'un niveau à l'autre sans relancer d'analyse.
//!
//! - Tailles réellement occupées sur le disque (blocs alloués), comme le Finder « sur le disque ».
//! - Liens physiques comptés une seule fois, liens symboliques jamais suivis.
//! - Dossiers illisibles (protégés par macOS) marqués « partiels » au lieu d'interrompre l'analyse.
//! - Seuls les dossiers et les gros fichiers deviennent des nœuds : les petits fichiers sont
//!   additionnés dans leur dossier, ce qui garde la mémoire raisonnable même avec des millions
//!   de fichiers.

use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

/// Fichiers à partir de cette taille : nœuds à part (gros fichiers, rectangles).
pub const BIG_FILE: u64 = 50 * 1024 * 1024;

/// Dossiers d'artefacts de build reconnus (régénérés au prochain build).
const ARTIFACT_DIRS: [&str; 9] = ["node_modules", "DerivedData", ".build", "Pods", ".gradle", ".next", ".nuxt", "__pycache__", ".turbo"];

/// Sous `/`, ces chemins doublonnent le reste (volume de données, autres disques) ou ne sont pas des fichiers.
const SKIP_UNDER_ROOT: [&str; 6] = ["/System/Volumes", "/Volumes", "/dev", "/Network", "/.vol", "/private/var/vm"];

#[derive(Debug)]
pub struct Node {
    pub name: String,
    pub is_dir: bool,
    /// Taille totale sur le disque, contenu compris.
    pub size: u64,
    /// Nombre de fichiers, contenu compris.
    pub files: u64,
    /// Taille et nombre des petits fichiers directement dans ce dossier (non détaillés).
    pub own_small: u64,
    pub own_small_files: u64,
    /// Date de modification la plus récente du contenu (secondes Unix).
    pub mtime: i64,
    /// Une partie du contenu n'a pas pu être lue.
    pub partial: bool,
    /// Dossier d'artefacts de build.
    pub artifact: bool,
    /// Triés du plus gros au plus petit.
    pub children: Vec<Node>,
}

/// Compteurs lus par la page pendant l'analyse.
#[derive(Default)]
pub struct Progress {
    pub files: AtomicU64,
    pub bytes: AtomicU64,
    pub cancelled: AtomicBool,
    pub current: Mutex<String>,
}

struct Context<'a> {
    progress: &'a Progress,
    /// (périphérique, inode) des fichiers à liens physiques multiples déjà comptés.
    seen_links: Mutex<HashSet<(u64, u64)>>,
    skip: Vec<PathBuf>,
}

/// Blocs réellement alloués (512 octets chacun), comme `du`.
fn allocated(meta: &fs::Metadata) -> u64 {
    meta.blocks() * 512
}

pub fn scan(root: &Path, progress: &Progress) -> Node {
    let skip = if root == Path::new("/") { SKIP_UNDER_ROOT.iter().map(PathBuf::from).collect() } else { Vec::new() };
    let ctx = Context { progress, seen_links: Mutex::new(HashSet::new()), skip };
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.to_string_lossy().into_owned());
    let mut node = scan_dir(root, name, &ctx);
    node.artifact = false;
    node
}

fn scan_dir(path: &Path, name: String, ctx: &Context) -> Node {
    let mut node = Node {
        name: name.clone(),
        is_dir: true,
        size: 0,
        files: 0,
        own_small: 0,
        own_small_files: 0,
        mtime: 0,
        partial: false,
        artifact: is_artifact(path, &name),
        children: Vec::new(),
    };
    if ctx.progress.cancelled.load(Ordering::Relaxed) {
        node.partial = true;
        return node;
    }
    if let Ok(mut current) = ctx.progress.current.try_lock() {
        *current = path.to_string_lossy().into_owned();
    }
    let Ok(entries) = fs::read_dir(path) else {
        node.partial = true;
        return node;
    };

    let mut subdirs = Vec::new();
    for entry in entries {
        let Ok(entry) = entry else { node.partial = true; continue };
        let child_path = entry.path();
        // symlink_metadata : un lien symbolique n'est jamais suivi
        let Ok(meta) = fs::symlink_metadata(&child_path) else { node.partial = true; continue };
        let child_name = entry.file_name().to_string_lossy().into_owned();
        node.mtime = node.mtime.max(meta.mtime());
        if meta.is_dir() {
            if !ctx.skip.iter().any(|s| s == &child_path) {
                subdirs.push((child_path, child_name));
            }
            continue;
        }
        // Fichier (ou lien symbolique : on compte la taille du lien lui-même)
        if meta.nlink() > 1 && meta.is_file() {
            let key = (meta.dev(), meta.ino());
            if !ctx.seen_links.lock().map(|mut seen| seen.insert(key)).unwrap_or(true) {
                continue;
            }
        }
        let size = allocated(&meta);
        node.files += 1;
        node.size += size;
        ctx.progress.files.fetch_add(1, Ordering::Relaxed);
        ctx.progress.bytes.fetch_add(size, Ordering::Relaxed);
        if size >= BIG_FILE {
            node.children.push(Node {
                name: child_name, is_dir: false, size, files: 1, own_small: 0, own_small_files: 0, mtime: meta.mtime(),
                partial: false, artifact: false, children: Vec::new(),
            });
        } else {
            node.own_small += size;
            node.own_small_files += 1;
        }
    }

    // Sous-dossiers en parallèle
    let children: Vec<Node> = subdirs.into_par_iter().map(|(p, n)| scan_dir(&p, n, ctx)).collect();
    for child in children {
        node.size += child.size;
        node.files += child.files;
        node.mtime = node.mtime.max(child.mtime);
        node.partial |= child.partial;
        node.children.push(child);
    }
    node.children.sort_by(|a, b| b.size.cmp(&a.size));
    node
}

fn is_artifact(path: &Path, name: &str) -> bool {
    if ARTIFACT_DIRS.contains(&name) {
        return true;
    }
    // target/ de Rust : seulement à côté d'un Cargo.toml
    name == "target" && path.parent().is_some_and(|p| p.join("Cargo.toml").exists())
}

// ---------------------------------------------------------------------------------------------
// Vues envoyées à la page

/// Un nœud tel que la page le reçoit, avec ses enfants sur quelques niveaux.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeView {
    /// Chemin d'indices depuis la racine (« 0/3/1 ») : identifiant pour zoomer.
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub files: u64,
    pub is_dir: bool,
    pub partial: bool,
    pub artifact: bool,
    pub mtime: i64,
    /// Regroupement « Autres » (petits éléments) ou « Fichiers » (petits fichiers du dossier).
    pub group: Option<String>,
    pub children: Vec<TreeView>,
}

/// Au-delà de ce nombre d'enfants, ou sous 1 % du parent, les éléments sont regroupés.
const MAX_CHILDREN: usize = 14;
const MIN_SHARE: f64 = 0.01;

pub fn find<'a>(root: &'a Node, id: &str) -> Option<&'a Node> {
    let mut node = root;
    for part in id.split('/').filter(|p| !p.is_empty()) {
        node = node.children.get(part.parse::<usize>().ok()?)?;
    }
    Some(node)
}

pub fn path_of(root_path: &Path, root: &Node, id: &str) -> Option<PathBuf> {
    let mut node = root;
    let mut path = root_path.to_path_buf();
    for part in id.split('/').filter(|p| !p.is_empty()) {
        node = node.children.get(part.parse::<usize>().ok()?)?;
        path.push(&node.name);
    }
    Some(path)
}

pub fn view(root: &Node, root_path: &Path, id: &str, depth: u32) -> Option<TreeView> {
    let node = find(root, id)?;
    let path = path_of(root_path, root, id)?;
    Some(build_view(node, id.to_string(), path, depth))
}

fn build_view(node: &Node, id: String, path: PathBuf, depth: u32) -> TreeView {
    let mut children = Vec::new();
    if depth > 0 && node.is_dir {
        let mut other_size = 0;
        let mut other_files = 0;
        for (index, child) in node.children.iter().enumerate() {
            let share = if node.size > 0 { child.size as f64 / node.size as f64 } else { 0.0 };
            if children.len() < MAX_CHILDREN && share >= MIN_SHARE {
                let child_id = if id.is_empty() { index.to_string() } else { format!("{id}/{index}") };
                children.push(build_view(child, child_id, path.join(&child.name), depth - 1));
            } else {
                other_size += child.size;
                other_files += child.files;
            }
        }
        let mut push_group = |kind: &str, size: u64, files: u64| {
            if size > 0 {
                children.push(TreeView {
                    id: format!("{id}#{kind}"), name: kind.into(), path: path.to_string_lossy().into_owned(),
                    size, files, is_dir: false, partial: false, artifact: false, mtime: node.mtime,
                    group: Some(kind.into()), children: Vec::new(),
                });
            }
        };
        push_group("files", node.own_small, node.own_small_files);
        push_group("other", other_size, other_files);
        children.sort_by(|a, b| b.size.cmp(&a.size));
    }
    TreeView {
        id,
        name: node.name.clone(),
        path: path.to_string_lossy().into_owned(),
        size: node.size,
        files: node.files,
        is_dir: node.is_dir,
        partial: node.partial,
        artifact: node.artifact,
        mtime: node.mtime,
        group: None,
        children,
    }
}

/// Élément d'une liste du panneau (gros fichiers, vieux et gros, artefacts).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    pub is_dir: bool,
}

fn walk<'a>(node: &'a Node, id: String, path: PathBuf, visit: &mut dyn FnMut(&'a Node, &str, &Path) -> bool) {
    for (index, child) in node.children.iter().enumerate() {
        let child_id = if id.is_empty() { index.to_string() } else { format!("{id}/{index}") };
        let child_path = path.join(&child.name);
        if visit(child, &child_id, &child_path) {
            walk(child, child_id, child_path, visit);
        }
    }
}

fn item(node: &Node, id: &str, path: &Path) -> Item {
    Item { id: id.into(), name: node.name.clone(), path: path.to_string_lossy().into_owned(), size: node.size, mtime: node.mtime, is_dir: node.is_dir }
}

/// Plus gros fichiers sous `id`.
pub fn largest_files(root: &Node, root_path: &Path, id: &str, limit: usize) -> Vec<Item> {
    let (Some(start), Some(path)) = (find(root, id), path_of(root_path, root, id)) else { return Vec::new() };
    let mut out = Vec::new();
    walk(start, id.into(), path, &mut |n, i, p| {
        if !n.is_dir { out.push(item(n, i, p)); }
        true
    });
    out.sort_by(|a, b| b.size.cmp(&a.size));
    out.truncate(limit);
    out
}

/// Éléments d'au moins `min_size`, pas modifiés depuis `before` (secondes Unix). Un dossier
/// retenu n'est pas détaillé : on ne liste pas aussi son contenu.
pub fn old_and_big(root: &Node, root_path: &Path, id: &str, before: i64, min_size: u64, limit: usize) -> Vec<Item> {
    let (Some(start), Some(path)) = (find(root, id), path_of(root_path, root, id)) else { return Vec::new() };
    let mut out = Vec::new();
    walk(start, id.into(), path, &mut |n, i, p| {
        if n.size < min_size { return false; }
        if n.mtime > 0 && n.mtime < before {
            out.push(item(n, i, p));
            return false;
        }
        true
    });
    out.sort_by(|a, b| b.size.cmp(&a.size));
    out.truncate(limit);
    out
}

/// Dossiers d'artefacts de build sous `id` (les artefacts imbriqués ne sont pas recomptés).
pub fn artifacts(root: &Node, root_path: &Path, id: &str) -> Vec<Item> {
    let (Some(start), Some(path)) = (find(root, id), path_of(root_path, root, id)) else { return Vec::new() };
    let mut out = Vec::new();
    walk(start, id.into(), path, &mut |n, i, p| {
        if n.artifact { out.push(item(n, i, p)); return false; }
        n.is_dir
    });
    out.sort_by(|a, b| b.size.cmp(&a.size));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(path: &Path, bytes: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = fs::File::create(path).unwrap();
        f.write_all(&vec![1u8; bytes]).unwrap();
    }

    fn sample() -> (tempdir::Dir, Node) {
        let dir = tempdir::Dir::new();
        let root = dir.path();
        write(&root.join("a/small.txt"), 10_000);
        write(&root.join("a/b/medium.bin"), 200_000);
        write(&root.join("proj/node_modules/x/index.js"), 50_000);
        write(&root.join("proj/src/main.js"), 5_000);
        write(&root.join("top.txt"), 3_000);
        // Lien physique : compté une seule fois
        fs::hard_link(root.join("a/b/medium.bin"), root.join("a/b/same.bin")).unwrap();
        // Lien symbolique vers un dossier : jamais suivi
        std::os::unix::fs::symlink(root.join("a"), root.join("link-to-a")).unwrap();
        let node = scan(root, &Progress::default());
        (dir, node)
    }

    #[test]
    fn sizes_add_up_and_children_are_sorted() {
        let (_d, node) = sample();
        let total_children: u64 = node.children.iter().map(|c| c.size).sum::<u64>() + node.own_small;
        assert_eq!(node.size, total_children);
        assert!(node.children.windows(2).all(|w| w[0].size >= w[1].size));
        let a = node.children.iter().find(|c| c.name == "a").unwrap();
        assert!(a.size >= 200_000, "a = {}", a.size);
    }

    #[test]
    fn hard_links_counted_once() {
        let (_d, node) = sample();
        let a = node.children.iter().find(|c| c.name == "a").unwrap();
        let b = a.children.iter().find(|c| c.name == "b").unwrap();
        assert_eq!(b.files, 1, "le second lien ne doit pas être compté");
    }

    #[test]
    fn symlinks_are_not_followed() {
        let (_d, node) = sample();
        assert!(node.children.iter().all(|c| c.name != "link-to-a" || !c.is_dir));
    }

    #[test]
    fn artifacts_are_detected() {
        let (d, node) = sample();
        let found = artifacts(&node, d.path(), "");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "node_modules");
        assert!(found[0].path.ends_with("proj/node_modules"));
    }

    #[test]
    fn view_navigates_by_index_path() {
        let (d, node) = sample();
        let root_view = view(&node, d.path(), "", 2).unwrap();
        let proj = root_view.children.iter().find(|c| c.name == "proj").unwrap();
        let proj_view = view(&node, d.path(), &proj.id, 1).unwrap();
        assert_eq!(proj_view.name, "proj");
        assert!(proj_view.path.ends_with("/proj"));
        assert!(proj_view.children.iter().any(|c| c.name == "node_modules"));
    }

    #[test]
    fn unreadable_dir_is_partial() {
        use std::os::unix::fs::PermissionsExt;
        if unsafe { libc_geteuid() } == 0 { return; } // root lit tout
        let (d, _) = sample();
        let locked = d.path().join("locked");
        write(&locked.join("secret.txt"), 1000);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let node = scan(d.path(), &Progress::default());
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(node.partial);
    }

    #[test]
    fn remove_updates_parent_sizes() {
        let (_d, mut node) = sample();
        let total = node.size;
        let proj_index = node.children.iter().position(|c| c.name == "proj").unwrap();
        let nm_index = node.children[proj_index].children.iter().position(|c| c.name == "node_modules").unwrap();
        let nm_size = node.children[proj_index].children[nm_index].size;
        let removed = remove(&mut node, &format!("{proj_index}/{nm_index}")).unwrap();
        assert_eq!(removed, nm_size);
        assert_eq!(node.size, total - nm_size);
        assert!(node.children.windows(2).all(|w| w[0].size >= w[1].size));
        assert!(remove(&mut node, "99").is_none());
    }

    extern "C" { #[link_name = "geteuid"] fn libc_geteuid() -> u32; }

    /// Dossier temporaire supprimé à la fin du test (sans dépendance).
    mod tempdir {
        use std::path::{Path, PathBuf};
        pub struct Dir(PathBuf);
        impl Dir {
            pub fn new() -> Self {
                // Compteur : sur macOS, l'horloge n'est précise qu'à la microseconde, et deux tests
                // lancés en parallèle obtenaient le même nom de dossier
                static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
                let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let p = std::env::temp_dir().join(format!("octopus-scan-{}-{n}", std::process::id()));
                std::fs::create_dir_all(&p).unwrap();
                Dir(p)
            }
            pub fn path(&self) -> &Path { &self.0 }
        }
        impl Drop for Dir {
            fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
        }
    }
}

/// Retire un nœud (mis à la Corbeille) et soustrait sa taille de ses parents.
/// Les identifiants de ses frères changent : la page redemande la vue ensuite.
pub fn remove(root: &mut Node, id: &str) -> Option<u64> {
    let indices: Vec<usize> = id.split('/').filter(|p| !p.is_empty()).map(|p| p.parse().ok()).collect::<Option<_>>()?;
    let (last, parents) = indices.split_last()?;
    fn go(node: &mut Node, parents: &[usize], last: usize) -> Option<(u64, u64)> {
        let removed = match parents.split_first() {
            None => {
                if last >= node.children.len() { return None; }
                let child = node.children.remove(last);
                (child.size, child.files)
            }
            Some((first, rest)) => go(node.children.get_mut(*first)?, rest, last)?,
        };
        node.size = node.size.saturating_sub(removed.0);
        node.files = node.files.saturating_sub(removed.1);
        Some(removed)
    }
    let (size, _) = go(root, parents, *last)?;
    // Les tris restent valables sauf chez les parents : on les refait
    fn resort(node: &mut Node, parents: &[usize]) {
        if let Some((first, rest)) = parents.split_first() {
            if let Some(child) = node.children.get_mut(*first) { resort(child, rest); }
        }
        node.children.sort_by(|a, b| b.size.cmp(&a.size));
    }
    resort(root, parents);
    Some(size)
}
