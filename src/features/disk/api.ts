// Appels de l'explorateur de disque (miroir de disk/commands.rs).
import { Channel, invoke } from "@tauri-apps/api/core";

export type ScanProgress = { files: number; bytes: number; current: string };
export type ScanSummary = { id: number; rootPath: string; size: number; files: number; partial: boolean; cancelled: boolean; durationMs: number };

export type TreeNode = {
  /** Chemin d'indices depuis la racine (« 0/3/1 ») ; « …#files » / « …#other » pour les regroupements. */
  id: string;
  name: string;
  path: string;
  size: number;
  files: number;
  isDir: boolean;
  partial: boolean;
  artifact: boolean;
  mtime: number;
  group: "files" | "other" | null;
  children: TreeNode[];
};

export type ListItem = { id: string; name: string; path: string; size: number; mtime: number; isDir: boolean };
export type Lists = { largest: ListItem[]; old: ListItem[]; artifacts: ListItem[]; artifactsSize: number };

export const diskApi = {
  scan: (path: string | null, onProgress: (p: ScanProgress) => void) => {
    const channel = new Channel<ScanProgress>();
    channel.onmessage = onProgress;
    return invoke<ScanSummary>("disk_scan", { path, onProgress: channel });
  },
  cancel: () => invoke<void>("disk_cancel"),
  tree: (scanId: number, nodeId: string) => invoke<TreeNode>("disk_tree", { scanId, nodeId, depth: 2 }),
  lists: (scanId: number, nodeId: string) => invoke<Lists>("disk_lists", { scanId, nodeId }),
  trash: (scanId: number, nodeId: string) => invoke<void>("disk_trash", { scanId, nodeId }),
};

/** Une couleur par élément du premier niveau, dans l'ordre de taille ; gris pour les regroupements. */
export const PALETTE = ["#7c3aed", "#ea580c", "#db2777", "#0891b2", "#16a34a", "#2563eb", "#ca8a04", "#e11d48", "#0d9488", "#9333ea", "#65a30d", "#c2410c", "#4f46e5", "#be185d"];
export const GROUP_COLOR = "#64748b";

export function colorOf(node: TreeNode, index: number): string {
  return node.group ? GROUP_COLOR : PALETTE[index % PALETTE.length];
}
