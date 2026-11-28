// Rapport de l'inspecteur (miroir de tools/inspector.rs) et verdict, comme AppInspector.swift.

export type Signature =
  | { kind: "apple" } | { kind: "appStore" } | { kind: "developerId"; name: string } | { kind: "development"; name: string }
  | { kind: "adHoc" } | { kind: "selfSigned"; name: string } | { kind: "unsigned" } | { kind: "unknown" };
export type Gatekeeper =
  | { kind: "notarized" } | { kind: "developerId" } | { kind: "appStore" } | { kind: "apple" }
  | { kind: "rejected"; reason: string | null } | { kind: "unknown" };
export type Pair = { key: string; value: string };

export type AppReport = {
  path: string; name: string; bundleId: string | null; version: string | null; minimumSystem: string | null;
  architectures: string[]; sizeBytes: number | null;
  signature: Signature | null; signatureValid: boolean | null; signatureError: string | null; authorities: string[];
  teamId: string | null; hardenedRuntime: boolean; signedAt: string | null;
  gatekeeper: Gatekeeper | null;
  quarantine: { agent: string | null; date: number | null; raw: string } | null;
  entitlements: Pair[]; privacyUsages: Pair[];
  loginItems: string[]; launchServices: string[]; systemExtensions: string[];
  frameworkCount: number; usesSparkle: boolean; isFromAppStore: boolean;
};

export type Verdict = "trusted" | "caution" | "danger";

export const SENSITIVE = new Set([
  "com.apple.security.cs.disable-library-validation",
  "com.apple.security.cs.allow-unsigned-executable-memory",
  "com.apple.security.cs.disable-executable-page-protection",
  "com.apple.security.cs.allow-dyld-environment-variables",
  "com.apple.security.get-task-allow",
  "com.apple.security.cs.debugger",
]);

const accepted = (g: Gatekeeper | null) => !!g && ["notarized", "developerId", "appStore", "apple"].includes(g.kind);

export function verdict(r: AppReport): Verdict {
  const sig = r.signature?.kind;
  if (r.signatureValid === false || sig === "unsigned") return "danger";
  if (r.gatekeeper?.kind === "rejected") return sig === "adHoc" || sig === "selfSigned" ? "caution" : "danger";
  if (r.gatekeeper?.kind === "developerId" || r.entitlements.some((e) => SENSITIVE.has(e.key))) return "caution";
  return accepted(r.gatekeeper) ? "trusted" : "caution";
}

/** Phrase de verdict (clé française). */
export function verdictTitle(r: AppReport): string {
  if (r.signatureValid === false) return "Signature invalide : l'app a été modifiée depuis sa signature";
  switch (r.signature?.kind) {
    case "unsigned": return "App non signée : son origine ne peut pas être vérifiée";
    case "adHoc": return "Signature locale, sans identité de développeur";
    case "selfSigned": return "Signée avec un certificat personnel, non reconnu par Apple";
  }
  switch (r.gatekeeper?.kind) {
    case "notarized": return "Signée et notarisée par Apple";
    case "appStore": return "Distribuée par le Mac App Store";
    case "apple": return "App du système, signée par Apple";
    case "developerId": return "Signée par un développeur identifié, mais pas notarisée";
    case "rejected": return "Gatekeeper refuserait de l'ouvrir";
    default: return "Vérification incomplète";
  }
}

/** Libellés français (clés de traduction) des droits connus. */
export const ENTITLEMENT_NAMES: Record<string, string> = {
  "com.apple.security.app-sandbox": "Bac à sable (sandbox) activé",
  "com.apple.security.network.client": "Connexions réseau sortantes",
  "com.apple.security.network.server": "Accepte des connexions réseau entrantes",
  "com.apple.security.files.user-selected.read-only": "Lit les fichiers que tu choisis",
  "com.apple.security.files.user-selected.read-write": "Lit et modifie les fichiers que tu choisis",
  "com.apple.security.files.downloads.read-write": "Accès au dossier Téléchargements",
  "com.apple.security.files.all": "Accès à tous les fichiers",
  "com.apple.security.device.camera": "Caméra",
  "com.apple.security.device.audio-input": "Micro",
  "com.apple.security.device.microphone": "Micro",
  "com.apple.security.device.usb": "Périphériques USB",
  "com.apple.security.device.bluetooth": "Bluetooth",
  "com.apple.security.personal-information.location": "Localisation",
  "com.apple.security.personal-information.addressbook": "Contacts",
  "com.apple.security.personal-information.calendars": "Calendriers",
  "com.apple.security.personal-information.photos-library": "Photothèque",
  "com.apple.security.automation.apple-events": "Pilote d'autres apps (AppleScript)",
  "com.apple.security.cs.allow-jit": "Compilation à la volée (JIT)",
  "com.apple.security.cs.allow-unsigned-executable-memory": "Exécute du code non signé en mémoire",
  "com.apple.security.cs.disable-library-validation": "Charge des bibliothèques non signées par son éditeur",
  "com.apple.security.cs.allow-dyld-environment-variables": "Accepte l'injection de bibliothèques (DYLD)",
  "com.apple.security.cs.disable-executable-page-protection": "Désactive la protection de la mémoire exécutable",
  "com.apple.security.get-task-allow": "Débogable par d'autres processus (build de développement)",
  "com.apple.security.cs.debugger": "Peut déboguer d'autres processus",
  "com.apple.security.virtualization": "Virtualisation",
  "com.apple.security.hypervisor": "Hyperviseur",
  "com.apple.developer.system-extension.install": "Installe des extensions système",
  "com.apple.developer.endpoint-security.client": "Surveillance de la sécurité du système (Endpoint Security)",
  "com.apple.developer.networking.networkextension": "Extension réseau (VPN, filtre)",
  "com.apple.application-identifier": "Identifiant d'application",
  "com.apple.developer.team-identifier": "Identifiant d'équipe",
  "keychain-access-groups": "Groupes du trousseau",
  "com.apple.security.application-groups": "Groupes d'apps (données partagées)",
};

export const PRIVACY_NAMES: Record<string, string> = {
  NSCameraUsageDescription: "Caméra", NSMicrophoneUsageDescription: "Micro", NSContactsUsageDescription: "Contacts",
  NSCalendarsUsageDescription: "Calendriers", NSCalendarsFullAccessUsageDescription: "Calendriers (accès complet)",
  NSRemindersUsageDescription: "Rappels", NSRemindersFullAccessUsageDescription: "Rappels (accès complet)",
  NSPhotoLibraryUsageDescription: "Photothèque", NSLocationUsageDescription: "Localisation",
  NSLocationWhenInUseUsageDescription: "Localisation", NSAppleEventsUsageDescription: "Pilotage d'autres apps",
  NSBluetoothAlwaysUsageDescription: "Bluetooth", NSSpeechRecognitionUsageDescription: "Reconnaissance vocale",
  NSDesktopFolderUsageDescription: "Dossier Bureau", NSDocumentsFolderUsageDescription: "Dossier Documents",
  NSDownloadsFolderUsageDescription: "Dossier Téléchargements", NSRemovableVolumesUsageDescription: "Volumes amovibles",
  NSNetworkVolumesUsageDescription: "Volumes réseau", NSSystemAdministrationUsageDescription: "Administration du système",
  NSLocalNetworkUsageDescription: "Réseau local", NSFaceIDUsageDescription: "Touch ID / Face ID",
  NSHomeKitUsageDescription: "Maison (HomeKit)", NSMotionUsageDescription: "Mouvements",
};
