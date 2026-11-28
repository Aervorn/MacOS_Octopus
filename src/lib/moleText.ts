// Textes que Mole écrit en anglais dans son JSON (santé, pression mémoire, batterie).
// On les ramène aux clés françaises de l'interface, traduites ensuite par tr().
// Un texte inconnu (nouvelle version de Mole) est affiché tel quel.

type Tr = (key: string, ...args: (string | number)[]) => string;

// Niveau global du score de santé
const LEVEL: Record<string, string> = {
  "Excellent": "Excellent état",
  "Good": "Bon état",
  "Fair": "État correct",
  "Needs Attention": "À surveiller",
};

// Points relevés par Mole : ce sont des problèmes (« Memory Pressure » = mémoire sous pression)
const ISSUES: Record<string, string> = {
  "High CPU": "processeur très sollicité",
  "High Memory": "mémoire très utilisée",
  "Memory Pressure": "mémoire sous pression",
  "Critical Memory": "mémoire saturée",
  "Disk Almost Full": "disque presque plein",
  "Disk SMART Failing": "disque défaillant (SMART)",
  "Overheating": "surchauffe",
  "Heavy Disk IO": "disque très sollicité",
  "Battery Service Soon": "batterie à remplacer bientôt",
  "Restart Recommended": "redémarrage conseillé",
};

const PRESSURE: Record<string, string> = {
  normal: "normale",
  warn: "élevée",
  critical: "critique",
};

const BATTERY: Record<string, string> = {
  "Healthy": "Bonne",
  "Good": "Bonne",
  "Normal": "Normale",
  "Fair": "Correcte",
  "Service Soon": "À remplacer bientôt",
  "Service Recommended": "Révision conseillée",
  "Replace Soon": "À remplacer bientôt",
  "Replace Now": "À remplacer",
};

const word = (table: Record<string, string>, text: string, tr: Tr) => {
  const key = table[text.trim()];
  return key ? tr(key) : text.trim();
};

/**
 * « Excellent: Memory Pressure, High CPU » : le score global, puis les points qui le font
 * baisser. → « Excellent état · à surveiller : mémoire sous pression, processeur très sollicité »
 */
export function healthMessage(message: string | undefined, tr: Tr): string | null {
  if (!message) return null;
  const [level, issues] = message.split(/:\s*/, 2);
  const head = word(LEVEL, level, tr);
  if (!issues) return head;
  const list = issues.split(/,\s*/).map((issue) => word(ISSUES, issue, tr)).join(", ");
  // « À surveiller » est déjà le niveau : pas besoin de le répéter
  return level.trim() === "Needs Attention" ? tr("À surveiller : {{0}}", list) : tr("{{0}} · à surveiller : {{1}}", head, list);
}

/** Pression mémoire de macOS : « normal », « warn », « critical ». */
export function memoryPressure(pressure: string | undefined, tr: Tr): string | null {
  return pressure ? word(PRESSURE, pressure, tr) : null;
}

/** État de la batterie (Mole ou system_profiler). */
export function batteryHealth(health: string | undefined, tr: Tr): string | null {
  return health ? word(BATTERY, health, tr) : null;
}
