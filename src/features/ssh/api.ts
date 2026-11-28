// Types et appels de l'outil SSH (miroir de tools/ssh côté Rust).
import { launchCommand } from "../../lib/launch";

export type SshKey = {
  name: string; privatePath: string | null; publicPath: string | null; keyType: string | null; bits: number | null;
  fingerprint: string | null; comment: string | null; hasPassphrase: boolean | null; inAgent: boolean; modified: number | null;
};
export type AgentKey = { fingerprint: string; bits: number | null; keyType: string | null; comment: string | null; publicKey: string; suggestedFileName: string };
export type Keys = { keys: SshKey[]; agentOnly: AgentKey[]; agentAvailable: boolean; agentSocket: string | null; defaultComment: string; directory: string };
export type OnePassword = { kind: "notUsed" } | { kind: "appNotRunning" } | { kind: "agentUnavailable" } | { kind: "active"; keyCount: number };

export type HostForm = {
  host: string; hostName: string; user: string; port: string; identityFile: string; proxyJump: string;
  identitiesOnly: boolean; addKeysToAgent: boolean; useKeychain: boolean; otherLines: string;
};
export type Block = { id: number; isMatch: boolean; header: string; rawText: string; form: HostForm };
export type ConfigFile = { preamble: string[]; blocks: Block[] };
export type Test =
  | { kind: "success" } | { kind: "authenticationFailed" } | { kind: "needsAgentApproval" } | { kind: "hostKeyProblem" }
  | { kind: "unreachable"; reason: string };

export type KnownHost = { line: number; hosts: string[] | null; keyType: string; marker: string | null };

export type TerminalRequest = {
  action: "generate" | "changePassphrase" | "changeComment" | "addToAgent" | "removeFromAgent" | "testInteractive" | "copyId";
  name?: string; fingerprint?: string; comment?: string; keyType?: "ed25519" | "rsa" | "ecdsa"; fileName?: string;
  keychain?: boolean; alias?: string; destination?: string;
};

export const sshLaunch = (request: TerminalRequest) => launchCommand("ssh_terminal", { request });

export const emptyForm = (): HostForm => ({
  host: "", hostName: "", user: "", port: "", identityFile: "", proxyJump: "",
  identitiesOnly: false, addKeysToAgent: false, useKeychain: false, otherLines: "",
});

/** « ~/… » plutôt que le chemin complet du dossier personnel. */
export const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** Copie dans le presse-papiers ; renvoie faux si la page n'y a pas accès. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
