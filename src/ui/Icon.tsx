// Icônes : correspondance entre les symboles SF Symbols du manifeste et Lucide.
import {
  BadgeCheck, BriefcaseMedical, Bug, CodeXml, FileLock, Flame, Hand, LockKeyhole, MemoryStick, RefreshCw, ShieldHalf,
  Activity, AppWindow, CircleArrowDown, ChartPie, CircleMinus, Coffee, Fingerprint, Gauge, Hammer,
  History, Key, LayoutGrid, Network, Package, Power, ScanSearch, Scissors, Settings, ShieldCheck,
  SlidersHorizontal, Sparkles, Folder, FileCog, Camera, PanelBottom, Search, SquareX, TextCursor, Trash2, Waypoints, Wrench, Zap, type LucideIcon,
} from "lucide-react";

const SYMBOLS: Record<string, LucideIcon> = {
  "arrow.down.circle": CircleArrowDown,
  "arrow.up.forward.app": AppWindow,
  bolt: Zap,
  "chart.pie": ChartPie,
  "checkmark.shield": ShieldCheck,
  "chevron.left.forwardslash.chevron.right": CodeXml,
  "clock.arrow.circlepath": History,
  "gauge.with.dots.needle.67percent": Gauge,
  gearshape: Settings,
  hammer: Hammer,
  key: Key,
  ladybug: Bug,
  "magnifyingglass.circle": ScanSearch,
  "minus.circle": CircleMinus,
  mug: Coffee,
  network: Network,
  "point.3.connected.trianglepath.dotted": Waypoints,
  power: Power,
  scissors: Scissors,
  shippingbox: Package,
  "slider.horizontal.3": SlidersHorizontal,
  sparkles: Sparkles,
  "square.grid.2x2": LayoutGrid,
  "text.cursor": TextCursor,
  touchid: Fingerprint,
  trash: Trash2,
  "waveform.path.ecg": Activity,
  "wrench.and.screwdriver": Wrench,
  "xmark.app": SquareX,
  // Vérifications de sécurité
  "lock.shield": LockKeyhole,
  "checkmark.seal": BadgeCheck,
  "hand.raised": Hand,
  "lock.doc": FileLock,
  flame: Flame,
  "arrow.triangle.2.circlepath": RefreshCw,
  "shield.lefthalf.filled": ShieldHalf,
  "cross.case": BriefcaseMedical,
  memorychip: MemoryStick,
  // Réglages cachés
  folder: Folder,
  "doc.badge.gearshape": FileCog,
  "camera.viewfinder": Camera,
  "dock.rectangle": PanelBottom,
  magnifyingglass: Search,
};

export function SymbolIcon({ symbol, size = 18, strokeWidth = 2 }: { symbol: string; size?: number; strokeWidth?: number }) {
  const Icon = SYMBOLS[symbol] ?? Sparkles;
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}
