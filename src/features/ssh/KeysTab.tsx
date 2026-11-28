import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Copy, FolderOpen, KeyRound, Lock, LockOpen, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { useSession } from "../../terminal/session";
import * as fmt from "../../lib/format";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { Modal } from "../../ui/Modal";
import { copyText, sshLaunch, type AgentKey, type Keys, type OnePassword, type SshKey, type TerminalRequest } from "./api";

type KeyTypeChoice = "ed25519" | "rsa" | "ecdsa";
const KEY_TYPES: [KeyTypeChoice, string][] = [["ed25519", "Ed25519"], ["rsa", "RSA 4096"], ["ecdsa", "ECDSA 521"]];

/** Clés de ~/.ssh et de l'agent (portage de SSHKeysView.swift). */
export function KeysTab({ keys, error, aliases, onePassword, reload }: {
  keys: Keys | null; error: string | null; aliases: string[]; onePassword: OnePassword; reload: () => void;
}) {
  const { tr } = useTr();
  const selection = useApp((s) => s.selection);
  const { running, start } = useSession();
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState({ type: "ed25519" as KeyTypeChoice, fileName: "id_ed25519", comment: "", keychain: true });
  const [commenting, setCommenting] = useState<SshKey | null>(null);
  const [comment, setComment] = useState("");
  const [trashing, setTrashing] = useState<SshKey | null>(null);
  const [sending, setSending] = useState<{ name?: string; fingerprint?: string; label: string } | null>(null);
  const [destination, setDestination] = useState<{ mode: "alias" | "address"; alias: string; address: string }>({ mode: "alias", alias: "", address: "" });
  const [saving, setSaving] = useState<AgentKey | null>(null);
  const [saveName, setSaveName] = useState("");

  const onePasswordAgent = keys?.agentSocket?.toLowerCase().includes("1password") ?? false;
  const terminal = (title: string, request: TerminalRequest) => start(title, selection, sshLaunch(request), reload);

  const copy = async (text: Promise<string>) => {
    try {
      setMessage((await copyText(await text)) ? tr("Clé publique copiée.") : tr("Le presse-papiers n'est pas accessible."));
    } catch (e) {
      setFailure(String(e));
    }
  };
  const copyFile = (k: SshKey) => copy(invoke<string>("ssh_public_key", { name: k.name, fingerprint: null }));
  const copyAgent = (k: AgentKey) => copy(Promise.resolve(k.publicKey));

  const fileExists = (name: string) => (keys?.keys ?? []).some((k) => k.name === name || k.name + ".pub" === name);
  const validName = (name: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name) && !name.endsWith(".pub");

  const openCreate = () => {
    const base = "id_ed25519";
    setNewKey({ type: "ed25519", fileName: fileExists(base) ? "" : base, comment: keys?.defaultComment ?? "", keychain: true });
    setCreating(true);
  };
  const create = () => {
    setCreating(false);
    // L'agent de 1Password refuse ssh-add (« agent refused operation »)
    terminal(tr("Nouvelle clé SSH"), { action: "generate", keyType: newKey.type, fileName: newKey.fileName.trim(), comment: newKey.comment, keychain: newKey.keychain && !onePasswordAgent });
  };

  const trash = async () => {
    const key = trashing!;
    setTrashing(null);
    try {
      await invoke("ssh_key_trash", { name: key.name });
      setMessage(tr("« {{0}} » est dans la Corbeille.", key.name));
      reload();
    } catch (e) {
      setFailure(String(e));
    }
  };

  const openSend = (target: { name?: string; fingerprint?: string; label: string }) => {
    setDestination({ mode: aliases.length ? "alias" : "address", alias: aliases[0] ?? "", address: "" });
    setSending(target);
  };
  const send = () => {
    const target = sending!;
    setSending(null);
    terminal(tr("Envoyer « {{0}} » vers un hôte", target.label), {
      action: "copyId", name: target.name, fingerprint: target.fingerprint,
      ...(destination.mode === "alias" ? { alias: destination.alias } : { destination: destination.address.trim() }),
    });
  };

  const saveAgentKey = async () => {
    const key = saving!;
    setSaving(null);
    try {
      const path = await invoke<string>("ssh_save_agent_key", { fingerprint: key.fingerprint, fileName: saveName.trim() });
      setMessage(tr("Clé publique enregistrée : {{0}}", path.replace(/^\/Users\/[^/]+/, "~")));
      reload();
    } catch (e) {
      setFailure(String(e));
    }
  };

  const typeLabel = (k: { keyType: string | null; bits: number | null }) => [k.keyType, k.bits && k.keyType !== "ED25519" ? k.bits : null].filter(Boolean).join(" ");

  return (
    <div className="settings-group">
      <div className="toolbar">
        <button className="button primary" onClick={openCreate} disabled={running}><Plus size={14} aria-hidden="true" />{tr("Nouvelle clé…")}</button>
        <span className="grow" />
        <button className="button" onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} />}
      {failure && <ErrorBanner message={failure} onRetry={() => setFailure(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {keys && !keys.agentAvailable && (
        <div className="error-banner warn-banner" role="status">
          <span><strong>{onePasswordAgent ? tr("Agent 1Password injoignable") : tr("Agent SSH injoignable")}</strong>{" "}
            {onePasswordAgent ? tr("Ouvre et déverrouille 1Password, puis vérifie Réglages › Développeur › « Utiliser l'agent SSH ».") : tr("Aucun agent SSH ne répond : les clés ne peuvent pas y être ajoutées.")}</span>
          {onePasswordAgent && <button className="button small" onClick={() => invoke("ssh_open_one_password")}>{tr("Ouvrir 1Password")}</button>}
        </div>
      )}
      {!keys && !error && <p className="loading">{tr("Chargement")}</p>}

      {keys && (
        <>
          <h2 className="settings-title">{tr("Dans ~/.ssh")}</h2>
          {keys.keys.length === 0 && (
            <div className="empty-state"><strong>{tr("Aucune clé SSH")}</strong><p>{tr("Crée ta première clé, Ed25519 de préférence.")}</p></div>
          )}
          <div className="key-list">
            {keys.keys.map((k) => (
              <article key={k.name} className="key-card">
                <div className="key-head">
                  <span className="tile-icon"><KeyRound size={18} /></span>
                  <div className="key-title">
                    <strong>{k.name}</strong>
                    <span className="muted small">{k.comment ?? "—"}</span>
                  </div>
                  <div className="key-badges">
                    {typeLabel(k) && <span className="pill">{typeLabel(k)}</span>}
                    {k.inAgent && <span className="pill ok">{tr("Dans l'agent")}</span>}
                    {k.hasPassphrase === true && <span className="pill" title={tr("Phrase de passe")}><Lock size={11} /> {tr("Phrase de passe")}</span>}
                    {k.hasPassphrase === false && <span className="pill warn"><LockOpen size={11} /> {tr("Sans phrase de passe")}</span>}
                    {!k.privatePath && <span className="pill">{tr("Clé publique seule")}</span>}
                    {!k.publicPath && <span className="pill warn">{tr("Clé publique absente")}</span>}
                  </div>
                </div>
                <div className="key-meta">
                  <span className="mono small selectable">{k.fingerprint ?? "—"}</span>
                  {k.modified && <span className="muted small">{tr("Modifiée le {{0}}", fmt.dateTime(new Date(k.modified * 1000)))}</span>}
                </div>
                <div className="key-actions">
                  <button className="button small" disabled={!k.publicPath} onClick={() => copyFile(k)}><Copy size={13} aria-hidden="true" />{tr("Copier la clé publique")}</button>
                  <button className="button small" disabled={!k.publicPath || running} onClick={() => openSend({ name: k.name, label: k.name })}><Send size={13} aria-hidden="true" />{tr("Envoyer vers un hôte…")}</button>
                  {k.privatePath && (k.inAgent
                    ? <button className="button small" disabled={running} onClick={() => terminal(tr("Retirer de l'agent"), { action: "removeFromAgent", name: k.name })}>{tr("Retirer de l'agent")}</button>
                    : <button className="button small" disabled={running || !keys.agentAvailable || onePasswordAgent} title={onePasswordAgent ? tr("L'agent de 1Password n'accepte pas l'ajout de clés : importe-la dans 1Password si tu veux l'utiliser avec son agent.") : undefined} onClick={() => terminal(tr("Ajouter à l'agent et au trousseau"), { action: "addToAgent", name: k.name })}>{tr("Ajouter à l'agent et au trousseau")}</button>)}
                  {k.privatePath && <button className="button small" disabled={running} onClick={() => terminal(tr("Changer la phrase de passe…"), { action: "changePassphrase", name: k.name })}>{tr("Changer la phrase de passe…")}</button>}
                  {k.privatePath && <button className="button small" disabled={running} onClick={() => { setComment(k.comment ?? ""); setCommenting(k); }}>{tr("Modifier le commentaire…")}</button>}
                  <span className="grow" />
                  <button className="icon-button bordered" title={tr("Afficher dans le Finder")} aria-label={tr("Afficher dans le Finder")} onClick={() => revealItemInDir(k.privatePath ?? k.publicPath!).catch(() => {})}><FolderOpen size={14} /></button>
                  <button className="icon-button bordered danger-icon" title={tr("Mettre à la corbeille…")} aria-label={tr("Mettre à la corbeille…")} onClick={() => setTrashing(k)}><Trash2 size={14} /></button>
                </div>
              </article>
            ))}
          </div>

          {keys.agentOnly.length > 0 && (
            <>
              <h2 className="settings-title">{onePasswordAgent ? tr("Dans l'agent 1Password") : tr("Dans l'agent SSH")}</h2>
              <p className="muted small">{tr("Clés détenues par l'agent, sans fichier dans ~/.ssh. La clé privée ne quitte jamais l'agent.")}</p>
              <div className="key-list">
                {keys.agentOnly.map((k) => (
                  <article key={k.fingerprint} className="key-card">
                    <div className="key-head">
                      <span className="tile-icon"><KeyRound size={18} /></span>
                      <div className="key-title"><strong>{k.comment ?? k.fingerprint}</strong><span className="mono small muted selectable">{k.fingerprint}</span></div>
                      <div className="key-badges">{typeLabel(k) && <span className="pill">{typeLabel(k)}</span>}<span className="pill ok">{tr("Dans l'agent")}</span>{onePassword.kind === "active" && <span className="pill">1Password</span>}</div>
                    </div>
                    <div className="key-actions">
                      <button className="button small" disabled={!k.publicKey} onClick={() => copyAgent(k)}><Copy size={13} aria-hidden="true" />{tr("Copier la clé publique")}</button>
                      <button className="button small" disabled={!k.publicKey || running} onClick={() => openSend({ fingerprint: k.fingerprint, label: k.comment ?? k.fingerprint })}><Send size={13} aria-hidden="true" />{tr("Envoyer vers un hôte…")}</button>
                      <button className="button small" disabled={!k.publicKey} onClick={() => { setSaveName(k.suggestedFileName); setSaving(k); }}>{tr("Enregistrer la clé publique dans ~/.ssh…")}</button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <Modal open={creating} title={tr("Nouvelle clé SSH")} submitLabel={tr("Créer")} onCancel={() => setCreating(false)} onSubmit={create}
             submitDisabled={!validName(newKey.fileName.trim()) || fileExists(newKey.fileName.trim())}>
        <div className="segmented" role="radiogroup" aria-label={tr("Type de clé")}>
          {KEY_TYPES.map(([id, label]) => (
            <button type="button" key={id} role="radio" aria-checked={newKey.type === id} className={newKey.type === id ? "selected" : ""}
                    onClick={() => setNewKey((n) => ({ ...n, type: id, fileName: n.fileName === `id_${n.type}` || !n.fileName ? `id_${id}` : n.fileName }))}>{label}</button>
          ))}
        </div>
        <label className="form-row"><span>{tr("Fichier (~/.ssh/)")}</span>
          <input className="input mono" value={newKey.fileName} spellCheck={false} onChange={(e) => setNewKey((n) => ({ ...n, fileName: e.target.value }))} /></label>
        {fileExists(newKey.fileName.trim()) && <span className="danger-text small">{tr("Une clé porte déjà ce nom : choisis-en un autre.")}</span>}
        <label className="form-row"><span>{tr("Commentaire")}</span>
          <input className="input" value={newKey.comment} onChange={(e) => setNewKey((n) => ({ ...n, comment: e.target.value }))} /></label>
        {onePasswordAgent
          ? <p className="muted small">{tr("L'agent de 1Password n'accepte pas l'ajout de clés : importe-la dans 1Password si tu veux l'utiliser avec son agent.")}</p>
          : <label className="toggle"><input type="checkbox" checked={newKey.keychain} onChange={(e) => setNewKey((n) => ({ ...n, keychain: e.target.checked }))} />
              <span>{tr("Ajouter à l'agent et au trousseau macOS")}</span></label>}
        <p className="muted small">{tr("La phrase de passe te sera demandée dans le terminal. Elle protège la clé si ton Mac est volé : recommandé.")}</p>
      </Modal>

      <Modal open={commenting !== null} title={tr("Modifier le commentaire")} submitLabel={tr("Modifier")} onCancel={() => setCommenting(null)}
             onSubmit={() => { const k = commenting!; setCommenting(null); terminal(tr("Modifier le commentaire"), { action: "changeComment", name: k.name, comment }); }}>
        <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} aria-label={tr("Commentaire")} autoFocus />
        <p className="muted small">{tr("Si la clé a une phrase de passe, elle te sera demandée dans le terminal.")}</p>
      </Modal>

      <Modal open={sending !== null} title={sending ? tr("Envoyer « {{0}} » vers un hôte", sending.label) : ""} submitLabel={tr("Envoyer")} onCancel={() => setSending(null)} onSubmit={send}
             submitDisabled={destination.mode === "alias" ? !destination.alias : !/^[A-Za-z0-9._@:[\]-]+$/.test(destination.address.trim()) || destination.address.trim().startsWith("-")}>
        <div className="segmented" role="radiogroup">
          <button type="button" role="radio" aria-checked={destination.mode === "alias"} className={destination.mode === "alias" ? "selected" : ""} disabled={!aliases.length}
                  onClick={() => setDestination((d) => ({ ...d, mode: "alias" }))}>{tr("Un hôte de ~/.ssh/config")}</button>
          <button type="button" role="radio" aria-checked={destination.mode === "address"} className={destination.mode === "address" ? "selected" : ""}
                  onClick={() => setDestination((d) => ({ ...d, mode: "address" }))}>{tr("Une autre adresse")}</button>
        </div>
        {destination.mode === "alias"
          ? <label className="form-row"><span>{tr("Hôte")}</span>
              <select className="input" value={destination.alias} onChange={(e) => setDestination((d) => ({ ...d, alias: e.target.value }))}>
                {aliases.map((a) => <option key={a} value={a}>{a}</option>)}
              </select></label>
          : <label className="form-row"><span>{tr("Adresse")}</span>
              <input className="input mono" value={destination.address} placeholder="utilisateur@192.168.1.10" spellCheck={false} onChange={(e) => setDestination((d) => ({ ...d, address: e.target.value }))} /></label>}
        <p className="muted small">{tr("La clé publique est ajoutée au fichier ~/.ssh/authorized_keys de l'hôte. Le mot de passe du compte distant te sera demandé une fois, dans le terminal. Pour un port autre que 22, crée plutôt l'hôte dans l'onglet Hôtes.")}</p>
      </Modal>

      <Modal open={saving !== null} title={tr("Enregistrer la clé publique dans ~/.ssh")} submitLabel={tr("Enregistrer")} onCancel={() => setSaving(null)} onSubmit={saveAgentKey}
             submitDisabled={!/^[A-Za-z0-9_][A-Za-z0-9._-]*\.pub$/.test(saveName.trim()) || fileExists(saveName.trim().replace(/\.pub$/, ""))}>
        <label className="form-row"><span>{tr("Nom du fichier")}</span>
          <input className="input mono" value={saveName} spellCheck={false} onChange={(e) => setSaveName(e.target.value)} /></label>
        <p className="muted small">{tr("Le fichier .pub pourra servir d'IdentityFile pour choisir cette clé de l'agent pour un hôte.")}</p>
      </Modal>

      <ConfirmDialog open={trashing !== null} title={trashing ? tr("Mettre « {{0}} » à la Corbeille ?", trashing.name) : ""}
        message={tr("La clé privée et la clé publique partent à la Corbeille. Les serveurs qui n'acceptent que cette clé ne te laisseront plus entrer.")}
        confirmLabel={tr("Mettre à la corbeille")} onConfirm={trash} onCancel={() => setTrashing(null)} />
    </div>
  );
}
