import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { CircleCheck, CircleX, FolderOpen, TriangleAlert } from "lucide-react";
import { useTr } from "../../i18n";
import { useSession } from "../../terminal/session";
import type { ConfigFile, Keys, OnePassword } from "./api";
import { KeysTab } from "./KeysTab";
import { HostsTab } from "./HostsTab";
import { KnownHostsTab } from "./KnownHostsTab";

type Tab = "keys" | "hosts" | "known";

/** Gestionnaire SSH (portage de SSHView.swift) : clés, hôtes de ~/.ssh/config, hôtes connus. */
export function SSHView() {
  const { tr } = useTr();
  const [tab, setTab] = useState<Tab>("keys");
  const [keys, setKeys] = useState<Keys | null>(null);
  const [config, setConfig] = useState<{ text: string; file: ConfigFile } | null>(null);
  const [onePassword, setOnePassword] = useState<OnePassword>({ kind: "notUsed" });
  const [keysError, setKeysError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const running = useSession((s) => s.running);

  const reloadKeys = useCallback(() => {
    invoke<Keys>("ssh_keys").then((k) => { setKeys(k); setKeysError(null); }).catch((e) => setKeysError(String(e)));
  }, []);
  const reloadConfig = useCallback(() => {
    invoke<{ text: string; file: ConfigFile }>("ssh_config_read").then(setConfig).catch(() => {});
  }, []);
  useEffect(() => { reloadKeys(); reloadConfig(); }, [reloadKeys, reloadConfig]);

  // Après une commande dans le terminal (nouvelle clé, phrase de passe, agent…), on relit tout
  useEffect(() => {
    if (!running) { reloadKeys(); setRevision((r) => r + 1); }
  }, [running, reloadKeys]);

  // État de l'agent 1Password, toutes les 4 secondes tant que la vue est affichée
  useEffect(() => {
    let previous = "";
    const check = () => invoke<OnePassword>("ssh_one_password").then((s) => {
      setOnePassword(s);
      // 1Password vient de démarrer ou de s'arrêter : les clés de l'agent changent
      const now = s.kind;
      if (previous && previous !== now) reloadKeys();
      previous = now;
    }).catch(() => {});
    check();
    const timer = window.setInterval(check, 4000);
    return () => window.clearInterval(timer);
  }, [reloadKeys]);

  const aliases = (config?.file.blocks ?? []).filter((b) => !b.isMatch && /^[^\s*?!]+$/.test(b.header)).map((b) => b.header);

  return (
    <div className="page">
      <div className="toolbar wrap">
        <div className="segmented" role="tablist" aria-label="SSH">
          {([["keys", "Clés"], ["hosts", "Hôtes"], ["known", "Hôtes connus"]] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>{tr(label)}</button>
          ))}
        </div>
        <span className="grow" />
        <OnePasswordBadge state={onePassword} />
        <button className="button" disabled={!keys} onClick={() => keys && revealItemInDir(keys.directory).catch(() => {})}>
          <FolderOpen size={14} aria-hidden="true" />{tr("Afficher ~/.ssh")}
        </button>
      </div>
      {tab === "keys" && <KeysTab keys={keys} error={keysError} aliases={aliases} onePassword={onePassword} reload={reloadKeys} />}
      {tab === "hosts" && <HostsTab config={config} keys={keys?.keys ?? []} reload={reloadConfig} usesOnePassword={onePassword.kind !== "notUsed"} />}
      {tab === "known" && <KnownHostsTab revision={revision} />}
    </div>
  );
}

/** État de l'agent 1Password, avec un bouton pour lancer l'app quand il ne répond pas. */
function OnePasswordBadge({ state }: { state: OnePassword }) {
  const { tr } = useTr();
  const open = () => invoke("ssh_open_one_password").catch(() => {});
  switch (state.kind) {
    case "notUsed":
      return null;
    case "active":
      return (
        <span className="badge ok"><CircleCheck size={14} aria-hidden="true" />
          {state.keyCount === 0 ? tr("1Password actif") : state.keyCount === 1 ? tr("1Password actif · 1 clé") : tr("1Password actif · {{0}} clés", state.keyCount)}
        </span>
      );
    case "appNotRunning":
      return (
        <span className="badge warn" title={tr("L'agent SSH de 1Password ne fonctionne que lorsque l'app est lancée.")}>
          <CircleX size={14} aria-hidden="true" />{tr("1Password fermé")}
          <button className="button small" onClick={open}>{tr("Ouvrir")}</button>
        </span>
      );
    case "agentUnavailable":
      return (
        <span className="badge warn" title={tr("1Password est lancé mais son agent ne répond pas : vérifie Réglages › Développeur › « Utiliser l'agent SSH ».")}>
          <TriangleAlert size={14} aria-hidden="true" />{tr("Agent 1Password inactif")}
          <button className="button small" onClick={open}>{tr("Ouvrir")}</button>
        </span>
      );
  }
}
