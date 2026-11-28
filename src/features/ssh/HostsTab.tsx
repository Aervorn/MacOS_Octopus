import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, CircleCheck, CircleX, Plus, RefreshCw, Terminal, Trash2, TriangleAlert } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { useSession } from "../../terminal/session";
import { ErrorBanner } from "../../ui/Card";
import { emptyForm, sshLaunch, tilde, type ConfigFile, type HostForm, type SshKey, type Test } from "./api";

type Row = { key: string; id: number | null; isMatch: boolean; rawText: string; form: HostForm; original: HostForm | null };

let counter = 0;
const nextKey = () => `b${counter++}`;
const sameForm = (a: HostForm, b: HostForm) => (Object.keys(a) as (keyof HostForm)[]).every((k) => a[k] === b[k]);
const patterns = (header: string) => header.trim().split(/\s+/).filter(Boolean);
const isConcrete = (header: string) => patterns(header).length === 1 && !/[*?!]/.test(header);
/** Même règle que Rust : une suite de quatre nombres doit être une IPv4 valide. */
function validHostName(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.startsWith("-") || !/^[A-Za-z0-9._:%[\]-]+$/.test(t)) return false;
  if (/^[\d.]+$/.test(t) && t.split(".").length === 4) return t.split(".").every((n) => n !== "" && Number(n) <= 255 && String(Number(n)) === n);
  return true;
}

/** Motif de ~/.ssh/config (« * », « ? ») appliqué à un alias. */
function globMatch(pattern: string, text: string): boolean {
  const re = "^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$";
  return new RegExp(re).test(text);
}
/** Un bloc s'applique à l'alias (négations « ! » comprises). */
function applies(header: string, alias: string): boolean {
  let matched = false;
  for (const p of patterns(header)) {
    if (p.startsWith("!")) { if (globMatch(p.slice(1), alias)) return false; } else if (globMatch(p, alias)) matched = true;
  }
  return matched;
}
/** Options d'un formulaire, comme ssh les lit. */
function directives(form: HostForm): [string, string][] {
  const out: [string, string][] = [];
  const add = (k: string, v: string) => { if (v.trim()) out.push([k, v.trim()]); };
  add("HostName", form.hostName); add("User", form.user); add("Port", form.port); add("IdentityFile", form.identityFile); add("ProxyJump", form.proxyJump);
  if (form.identitiesOnly) out.push(["IdentitiesOnly", "yes"]);
  if (form.addKeysToAgent) out.push(["AddKeysToAgent", "yes"]);
  if (form.useKeychain) out.push(["UseKeychain", "yes"]);
  for (const line of form.otherLines.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const m = t.match(/^([^\s=]+)[\s=]+(.*)$/);
    if (m) out.push([m[1], m[2].replace(/^"(.*)"$/, "$1")]);
  }
  return out;
}
// Ces options peuvent apparaître plusieurs fois : elles s'additionnent
const CUMULATIVE = new Set(["identityfile", "localforward", "remoteforward", "dynamicforward", "certificatefile", "sendenv"]);

/** Hôtes de ~/.ssh/config (portage de SSHHostsView.swift). */
export function HostsTab({ config, keys, reload, usesOnePassword }: {
  config: { text: string; file: ConfigFile } | null; keys: SshKey[]; reload: () => void; usesOnePassword: boolean;
}) {
  const { tr } = useTr();
  const selection = useApp((s) => s.selection);
  const { running, start } = useSession();
  const [rows, setRows] = useState<Row[]>([]);
  const [initial, setInitial] = useState<Row[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, Test | "testing">>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reset = (file: ConfigFile) => {
    const list = file.blocks.map((b) => ({ key: nextKey(), id: b.id, isMatch: b.isMatch, rawText: b.rawText, form: b.form, original: b.form }));
    setRows(list);
    setInitial(list);
    setSelected((s) => (list.some((r) => r.key === s) ? s : list[0]?.key ?? null));
  };
  useEffect(() => { if (config) reset(config.file); }, [config]);

  const changed = rows.length !== initial.length || rows.some((r, i) => r.key !== initial[i]?.key || !r.original || !sameForm(r.form, r.original));
  const current = rows.find((r) => r.key === selected) ?? null;
  const update = (patch: Partial<HostForm>) => setRows((rs) => rs.map((r) => (r.key === selected ? { ...r, form: { ...r.form, ...patch } } : r)));
  const move = (key: string, delta: number) => setRows((rs) => {
    const i = rs.findIndex((r) => r.key === key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= rs.length) return rs;
    const next = [...rs];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const add = () => {
    const row: Row = { key: nextKey(), id: null, isMatch: false, rawText: "", form: { ...emptyForm(), host: "nouvel-hote" }, original: null };
    // Avant « Host * » s'il existe : ssh garde la première valeur, les options par défaut vont à la fin
    setRows((rs) => {
      const star = rs.findIndex((r) => !r.isMatch && r.form.host.trim() === "*");
      return star < 0 ? [...rs, row] : [...rs.slice(0, star), row, ...rs.slice(star)];
    });
    setSelected(row.key);
  };
  const remove = (key: string) => {
    setRows((rs) => rs.filter((r) => r.key !== key));
    if (selected === key) setSelected(null);
  };

  const save = async () => {
    if (!config) return;
    setSaving(true);
    setMessage(null);
    try {
      await invoke("ssh_config_save", { base: config.text, blocks: rows.map((r) => ({ id: r.id, form: r.isMatch ? null : r.form })) });
      setMessage(tr("~/.ssh/config enregistré (copie de l'ancien fichier : config.octopus-backup)."));
      setTests({});
      reload();
    } catch (e) {
      setError(String(e));
    }
    setSaving(false);
  };

  const test = async (alias: string) => {
    setTests((t) => ({ ...t, [alias]: "testing" }));
    try {
      const result = await invoke<Test>("ssh_test", { alias });
      setTests((t) => ({ ...t, [alias]: result }));
    } catch (e) {
      setTests((t) => ({ ...t, [alias]: { kind: "unreachable", reason: String(e) } }));
    }
  };

  const inherited = useMemo(() => {
    if (!current || current.isMatch || !isConcrete(current.form.host)) return [];
    const alias = current.form.host.trim();
    const seen = new Set<string>();
    const result: { keyword: string; value: string; source: string; ignored: boolean }[] = [];
    for (const r of rows) {
      if (r.isMatch || !applies(r.form.host, alias)) continue;
      for (const [keyword, value] of directives(r.form)) {
        const k = keyword.toLowerCase();
        const ignored = !CUMULATIVE.has(k) && seen.has(k);
        seen.add(k);
        if (r.key !== current.key) result.push({ keyword, value, source: r.form.host.trim(), ignored });
      }
    }
    return result;
  }, [rows, current]);

  const keyPaths = keys.flatMap((k) => (k.privatePath ? [tilde(k.privatePath)] : k.publicPath ? [tilde(k.publicPath)] : []));

  const testLabel = (t: Test): string => {
    switch (t.kind) {
      case "success": return tr("Connexion réussie");
      case "authenticationFailed": return tr("Joignable, authentification refusée");
      case "needsAgentApproval": return tr("Joignable, validation 1Password requise");
      case "hostKeyProblem": return tr("Clé d'hôte inconnue ou modifiée");
      case "unreachable": return tr("Injoignable : {{0}}", t.reason);
    }
  };

  const title = (r: Row) => r.isMatch ? `Match ${r.form.host}` : r.form.host.trim() || "—";
  const subtitle = (r: Row) => r.isMatch ? tr("Bloc « Match »")
    : isConcrete(r.form.host) ? [r.form.user && `${r.form.user}@`, r.form.hostName || r.form.host, r.form.port && `:${r.form.port}`].filter(Boolean).join("")
    : patterns(r.form.host).length > 1 && !/[*?!]/.test(r.form.host) ? tr("Options communes à {{0}} hôtes", patterns(r.form.host).length) : tr("Options par défaut");

  const result = current && isConcrete(current.form.host) ? tests[current.form.host.trim()] : undefined;
  const savedAlias = current && current.id !== null && current.original && sameForm(current.form, current.original) && isConcrete(current.form.host);

  return (
    <div className="settings-group">
      <div className="toolbar">
        <button className="button" onClick={add}><Plus size={14} aria-hidden="true" />{tr("Ajouter un hôte")}</button>
        <span className="grow" />
        {changed && <span className="warn small">{tr("Modifications non enregistrées")}</span>}
        <button className="button" onClick={() => config && reset(config.file)} disabled={!changed || saving}>{tr("Annuler les modifications")}</button>
        <button className="button primary" onClick={save} disabled={!changed || saving || rows.some((r) => !r.isMatch && (!r.form.host.trim() || !validHostName(r.form.hostName) || /\s/.test(r.form.user.trim())))}>{tr("Enregistrer")}</button>
        <button className="button" onClick={reload} disabled={saving}><RefreshCw size={14} aria-hidden="true" />{tr("Recharger")}</button>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!config && <p className="loading">{tr("Chargement")}</p>}
      {config && rows.length === 0 && <div className="empty-state"><strong>{tr("Aucun hôte")}</strong><p>{tr("~/.ssh/config est vide ou absent.")}</p></div>}

      {rows.length > 0 && (
        <div className="master-detail">
          <ul className="host-list" aria-label={tr("Hôtes")}>
            {rows.map((r, i) => (
              <li key={r.key} className={r.key === selected ? "selected" : ""}>
                <button className="host-item" onClick={() => setSelected(r.key)}>
                  <span className="name">{title(r)}{(!r.original || !sameForm(r.form, r.original)) && <span className="dot-changed" title={tr("Modifications non enregistrées")} />}</span>
                  <span className="muted small">{subtitle(r)}</span>
                </button>
                <span className="host-tools">
                  <button className="icon-button" disabled={i === 0} onClick={() => move(r.key, -1)} aria-label={tr("Monter")}><ArrowUp size={13} /></button>
                  <button className="icon-button" disabled={i === rows.length - 1} onClick={() => move(r.key, 1)} aria-label={tr("Descendre")}><ArrowDown size={13} /></button>
                  <button className="icon-button" onClick={() => remove(r.key)} title={tr("Supprimer l'hôte")} aria-label={tr("Supprimer l'hôte")}><Trash2 size={13} /></button>
                </span>
              </li>
            ))}
          </ul>

          <div className="host-editor">
            {!current && <p className="empty-state">{tr("Choisis un hôte")}</p>}
            {current?.isMatch && (
              <>
                <div className="notice">{tr("Les blocs conditionnels ne se modifient pas ici. Ils sont conservés tels quels.")}</div>
                <pre className="code-view selectable">{current.rawText}</pre>
              </>
            )}
            {current && !current.isMatch && (
              <>
                {!isConcrete(current.form.host) && (
                  <div className="notice">{tr("Ces options s'appliquent à tous les hôtes qui correspondent au motif, sauf si elles sont fixées dans un bloc placé plus haut.")}</div>
                )}
                <div className="form-grid">
                  <label><span>{isConcrete(current.form.host) ? tr("Alias (Host)") : tr("Hôtes concernés (Host)")}</span>
                    <input className="input mono" value={current.form.host} placeholder={tr("homelab, github.com, *.lan…")} spellCheck={false} onChange={(e) => update({ host: e.target.value })} /></label>
                  <label><span>{tr("Adresse (HostName)")}</span>
                    <input className={`input mono ${validHostName(current.form.hostName) ? "" : "invalid"}`} value={current.form.hostName} placeholder={tr("192.168.1.10 ou serveur.exemple.fr")} spellCheck={false} onChange={(e) => update({ hostName: e.target.value })} /></label>
                  <label><span>{tr("Utilisateur (User)")}</span>
                    <input className={`input mono ${/\s/.test(current.form.user.trim()) ? "invalid" : ""}`} value={current.form.user} spellCheck={false} onChange={(e) => update({ user: e.target.value })} /></label>
                  <label><span>Port</span>
                    <input className={`input mono ${current.form.port && !/^\d{1,5}$/.test(current.form.port.trim()) ? "invalid" : ""}`} value={current.form.port} placeholder="22" onChange={(e) => update({ port: e.target.value })} /></label>
                  <label><span>{tr("Rebond (ProxyJump)")}</span>
                    <input className="input mono" value={current.form.proxyJump} placeholder="bastion" spellCheck={false} onChange={(e) => update({ proxyJump: e.target.value })} /></label>
                  <label><span>{tr("Clé")}</span>
                    <input className="input mono" list="ssh-key-paths" value={current.form.identityFile} placeholder="~/.ssh/id_ed25519" spellCheck={false} onChange={(e) => update({ identityFile: e.target.value })} />
                    <datalist id="ssh-key-paths">{keyPaths.map((p) => <option key={p} value={p} />)}</datalist></label>
                </div>
                <div className="toggle-column">
                  <label className="toggle"><input type="checkbox" checked={current.form.identitiesOnly} onChange={(e) => update({ identitiesOnly: e.target.checked })} /><span>{tr("N'essayer que cette clé (IdentitiesOnly)")}</span></label>
                  <label className="toggle"><input type="checkbox" checked={current.form.addKeysToAgent} onChange={(e) => update({ addKeysToAgent: e.target.checked })} /><span>{tr("Ajouter la clé à l'agent à la connexion (AddKeysToAgent)")}</span></label>
                  <label className="toggle"><input type="checkbox" checked={current.form.useKeychain} onChange={(e) => update({ useKeychain: e.target.checked })} /><span>{tr("Phrase de passe dans le trousseau macOS (UseKeychain)")}</span></label>
                </div>
                <label className="form-stack"><span>{tr("Autres options")}</span>
                  <textarea className="input mono code-editor" rows={4} value={current.form.otherLines} spellCheck={false} onChange={(e) => update({ otherLines: e.target.value })} />
                  <span className="muted small">{tr("Une option par ligne, par exemple « ServerAliveInterval 60 ». Conservées telles quelles.")}</span></label>

                {inherited.length > 0 && (
                  <section className="inherited">
                    <h3>{tr("Options héritées")}</h3>
                    <p className="muted small">{tr("Définies dans d'autres blocs qui s'appliquent aussi à cet hôte.")}</p>
                    <ul>
                      {inherited.map((o, i) => (
                        <li key={i} className={o.ignored ? "ignored" : ""}>
                          <span className="mono small">{o.keyword} {o.value}</span>
                          <span className="muted small">{o.ignored ? tr("remplacée · {{0}}", o.source) : o.source}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {isConcrete(current.form.host) && (
                  <section className="connection">
                    <h3>{tr("Connexion")}</h3>
                    {!savedAlias && <p className="muted small">{tr("Enregistre d'abord : le test utilise le fichier sur le disque.")}</p>}
                    <div className="toolbar">
                      <button className="button" disabled={!savedAlias || result === "testing"} onClick={() => test(current.form.host.trim())}>
                        {result === "testing" && <span className="spinner dark" />}{tr("Tester la connexion")}
                      </button>
                      <button className="button" disabled={!savedAlias || running} title={tr("Connexion interactive : affiche les questions (mot de passe, clé d'hôte) et les erreurs de ssh")}
                              onClick={() => start(`ssh ${current.form.host.trim()}`, selection, sshLaunch({ action: "testInteractive", alias: current.form.host.trim() }))}>
                        <Terminal size={14} aria-hidden="true" />{tr("Dans le terminal")}
                      </button>
                    </div>
                    {result && result !== "testing" && (
                      <div className={`test-result ${result.kind === "success" ? "ok" : result.kind === "unreachable" ? "bad" : "warn"}`}>
                        {result.kind === "success" ? <CircleCheck size={15} /> : result.kind === "unreachable" ? <CircleX size={15} /> : <TriangleAlert size={15} />}
                        <span>{testLabel(result)}</span>
                      </div>
                    )}
                    {result && result !== "testing" && result.kind === "needsAgentApproval" && (
                      <p className="muted small">{tr("Le serveur répond. 1Password demande de valider chaque connexion (Touch ID), ce qu'un test sans interaction ne peut pas faire : « Dans le terminal » le permet.")}</p>
                    )}
                    {result && result !== "testing" && result.kind === "authenticationFailed" && !usesOnePassword && (
                      <p className="muted small">{tr("Le test se fait sans mot de passe ni question : la clé doit être dans l'agent SSH, ou sans phrase de passe. « Dans le terminal » montre ce qui bloque.")}</p>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
