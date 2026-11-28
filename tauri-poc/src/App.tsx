import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import TerminalView from "./Terminal";
import * as ipc from "./ipc";

type Status = "todo" | "ok" | "ko";
type ProtoId = "pty" | "admin" | "icons" | "build" | "fda";

const PROTOTYPES: { id: ProtoId; title: string; subtitle: string }[] = [
  { id: "pty", title: "Terminal intégré", subtitle: "portable-pty + xterm.js à la place de SwiftTerm" },
  { id: "admin", title: "Droits administrateur", subtitle: "sudo + Touch ID, sinon fenêtre de mot de passe" },
  { id: "icons", title: "Icônes d'apps", subtitle: "NSWorkspace via objc2, en PNG" },
  { id: "build", title: "Build et signature", subtitle: "Binaire universel signé « Aervorn Code Signing »" },
  { id: "fda", title: "Accès complet au disque", subtitle: "Hérité par les commandes lancées ?" },
];

export default function App() {
  const [current, setCurrent] = useState<ProtoId>("pty");
  // Verdicts notés à la main, gardés d'une session à l'autre
  const [statuses, setStatuses] = useState<Record<ProtoId, Status>>(() => {
    try {
      return { pty: "todo", admin: "todo", icons: "todo", build: "todo", fda: "todo", ...JSON.parse(localStorage.getItem("poc-statuses") ?? "{}") };
    } catch {
      return { pty: "todo", admin: "todo", icons: "todo", build: "todo", fda: "todo" };
    }
  });
  const setStatus = (id: ProtoId, status: Status) => {
    const next = { ...statuses, [id]: status };
    setStatuses(next);
    try { localStorage.setItem("poc-statuses", JSON.stringify(next)); } catch { /* stockage indisponible */ }
  };
  const proto = PROTOTYPES.find((p) => p.id === current)!;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="titlebar" data-tauri-drag-region />
        <div className="brand">Octopus · étape 0</div>
        {PROTOTYPES.map((p, index) => (
          <button key={p.id} className={`nav-item ${p.id === current ? "selected" : ""}`} onClick={() => setCurrent(p.id)}>
            <span className="nav-index">{index + 1}</span>
            <span className="nav-title">{p.title}</span>
            <span className={`dot ${statuses[p.id]}`} />
          </button>
        ))}
      </aside>
      <main className="detail">
        <div className="titlebar" data-tauri-drag-region />
        <header className="tool-header">
          <div>
            <h1>{proto.title}</h1>
            <p>{proto.subtitle}</p>
          </div>
          <div className="verdict">
            <span>Verdict</span>
            <button className={statuses[current] === "ok" ? "ok active" : "ok"} onClick={() => setStatus(current, "ok")}>Ça marche</button>
            <button className={statuses[current] === "ko" ? "ko active" : "ko"} onClick={() => setStatus(current, "ko")}>Problème</button>
          </div>
        </header>
        <section className="panel">
          {current === "pty" && <PtyPanel />}
          {current === "admin" && <AdminPanel />}
          {current === "icons" && <IconsPanel />}
          {current === "build" && <BuildPanel />}
          {current === "fda" && <FdaPanel />}
        </section>
      </main>
    </div>
  );
}

// 1. Terminal ---------------------------------------------------------------------------

const PRESETS: { label: string; command: string; check: string }[] = [
  { label: "mo status", command: "mo status", check: "TUI en couleurs, redimensionnement, q pour quitter" },
  { label: "mo analyze", command: "mo analyze", check: "Navigation au clavier (flèches, Entrée)" },
  { label: "mo uninstall --dry-run", command: "mo uninstall --dry-run", check: "Sélecteur interactif d'apps" },
  { label: "sudo -v (Touch ID)", command: "sudo -k; sudo -v && echo 'sudo OK'", check: "Touch ID ou mot de passe demandé dans le terminal" },
  { label: "Débit", command: "seq 1 300000", check: "300 000 lignes : regarde le temps affiché" },
  { label: "Couleurs", command: "for i in {0..255}; do printf '\\e[48;5;%sm %3s \\e[0m' $i $i; (( (i+1) % 16 == 0 )) && echo; done", check: "256 couleurs bien rendues" },
  { label: "Ctrl-C", command: "echo 'Appuie sur Ctrl-C'; sleep 60", check: "Ctrl-C arrête la commande (signal Interrupt)" },
];

function PtyPanel() {
  const [command, setCommand] = useState(PRESETS[0].command);
  const [run, setRun] = useState<{ key: number; command: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const check = PRESETS.find((p) => p.command === command)?.check;

  const launch = (line: string) => {
    setCommand(line);
    setResult(null);
    setRunning(true);
    setRun({ key: Date.now(), command: line });
  };

  return (
    <div className="stack fill">
      <div className="presets">
        {PRESETS.map((p) => (
          <button key={p.label} className="chip" onClick={() => launch(p.command)}>{p.label}</button>
        ))}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); launch(command); }}>
        <input className="mono grow" value={command} onChange={(e) => setCommand(e.target.value)} spellCheck={false} />
        <button type="submit" className="primary">Lancer</button>
      </form>
      <div className="hint">
        {check ? `À vérifier : ${check}.` : "Commande libre, lancée par zsh -l -c."}
        {running && " En cours…"}
        {result && ` ${result}`}
      </div>
      <div className="terminal-frame">
        {run ? (
          <TerminalView
            commandLine={run.command}
            runKey={run.key}
            onExit={(code, signal, stats) => {
              setRunning(false);
              const end = signal ? `Interrompu par un signal (${signal})` : `Terminé, code ${code ?? "?"}`;
              setResult(`${end} · ${(stats.bytes / 1024).toFixed(0)} Ko en ${stats.millis} ms.`);
            }}
          />
        ) : (
          <div className="empty">Choisis une commande ci-dessus.</div>
        )}
      </div>
    </div>
  );
}

// 2. Droits administrateur -------------------------------------------------------------

function AdminPanel() {
  const [touchId, setTouchId] = useState<boolean | null>(null);
  const [result, setResult] = useState<ipc.PrivilegedResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { ipc.touchIdStatus().then(setTouchId); }, []);

  const go = async () => {
    setBusy(true); setError(null); setResult(null);
    try { setResult(await ipc.privilegedRun()); } catch (e) { setError(String(e)); }
    setBusy(false);
  };

  return (
    <div className="stack">
      <div className="cards">
        <Card label="Touch ID pour sudo" value={touchId === null ? "…" : touchId ? "Activé" : "Désactivé"}
              hint={touchId ? "Attendu : demande Touch ID" : "Attendu : fenêtre de mot de passe de macOS"} />
        <Card label="Méthode utilisée" value={result?.method ?? "—"} />
        <Card label="Durée" value={result ? `${result.millis} ms` : "—"} />
      </div>
      <p>Lance <code>id -u; whoami</code> en root, sans terminal. Attendu : <code>0</code> puis <code>root</code>. Essaie aussi d'annuler la demande : un message « Autorisation annulée » doit s'afficher.</p>
      <div><button className="primary" onClick={go} disabled={busy}>{busy ? "En attente de l'autorisation…" : "Lancer en root"}</button></div>
      {result && <pre className="output">{result.output}</pre>}
      {error && <pre className="output error">{error}</pre>}
      <p className="hint">Si Touch ID est désactivé, tu peux aussi tester les deux chemins en lançant <code>mo touchid enable</code> dans le terminal du prototype 1.</p>
    </div>
  );
}

// 3. Icônes ----------------------------------------------------------------------------

const DEFAULT_PATHS = [
  "/Applications/Safari.app",
  "/System/Library/CoreServices/Finder.app",
  "/System/Applications/Utilities/Terminal.app",
  "/Applications/Octopus.app",
  "/Applications",
  "/etc/hosts",
].join("\n");

function IconsPanel() {
  const [paths, setPaths] = useState(DEFAULT_PATHS);
  const [size, setSize] = useState(128);
  const [icons, setIcons] = useState<(ipc.AppIcon | { path: string; error: string })[]>([]);
  const [total, setTotal] = useState<number | null>(null);

  const load = async () => {
    const start = performance.now();
    const list = paths.split("\n").map((p) => p.trim()).filter(Boolean);
    const results = await Promise.all(list.map((p) => ipc.appIcon(p, size).catch((e) => ({ path: p, error: String(e) }))));
    setIcons(results);
    setTotal(Math.round(performance.now() - start));
  };

  return (
    <div className="stack">
      <p>Un chemin par ligne (app, dossier ou fichier). Attendu : les vraies icônes de macOS, nettes en Retina.</p>
      <textarea className="mono" rows={6} value={paths} onChange={(e) => setPaths(e.target.value)} spellCheck={false} />
      <div className="row">
        <label>Taille <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
          {[32, 64, 128, 256, 512].map((s) => <option key={s} value={s}>{s} pt</option>)}
        </select></label>
        <button className="primary" onClick={load}>Afficher les icônes</button>
        {total !== null && <span className="hint">{icons.length} icônes en {total} ms</span>}
      </div>
      <div className="icon-grid">
        {icons.map((icon) => (
          <figure key={icon.path} className="icon-cell">
            {"dataUrl" in icon ? <img src={icon.dataUrl} width={Math.min(size, 128)} height={Math.min(size, 128)} alt="" /> : <div className="icon-error">✕</div>}
            <figcaption title={icon.path}>{icon.path.split("/").pop()}</figcaption>
            <small>{"dataUrl" in icon ? `${icon.pixels} px · ${(icon.bytes / 1024).toFixed(0)} Ko · ${icon.millis} ms` : icon.error}</small>
          </figure>
        ))}
      </div>
    </div>
  );
}

// 4. Build et signature ----------------------------------------------------------------

function BuildPanel() {
  const [info, setInfo] = useState<ipc.BuildInfo | null>(null);
  useEffect(() => { ipc.buildInfo().then(setInfo); }, []);
  if (!info) return <p>Lecture…</p>;
  const universal = info.archs.includes("x86_64") && info.archs.includes("arm64");
  return (
    <div className="stack">
      <div className="cards">
        <Card label="Architectures du binaire" value={info.archs || "?"} hint={universal ? "Universel" : "Pas universel (normal en tauri dev)"} tone={universal ? "ok" : "warn"} />
        <Card label="Code en cours" value={info.runningArch} hint={info.translated ? "Sous Rosetta" : "Natif"} />
        <Card label="macOS" value={info.macosVersion} />
      </div>
      <dl className="values">
        <dt>Exécutable</dt><dd className="mono">{info.executable}</dd>
        <dt>Paquet .app</dt><dd className="mono">{info.bundle ?? "aucun (lancé avec tauri dev)"}</dd>
        <dt>Signature</dt><dd><pre className="output">{info.signature || "—"}</pre></dd>
      </dl>
      <p className="hint">Attendu après <code>npm run tauri build -- --target universal-apple-darwin</code> : « x86_64 arm64 », Authority=Aervorn Code Signing, et un DMG dans <code>src-tauri/target/universal-apple-darwin/release/bundle/dmg</code>.</p>
    </div>
  );
}

// 5. Accès complet au disque -----------------------------------------------------------

function FdaPanel() {
  const [report, setReport] = useState<ipc.FdaReport | null>(null);
  const refresh = () => ipc.fdaCheck().then(setReport);
  useEffect(() => {
    refresh();
    // Retour depuis Réglages Système : on revérifie, comme Permissions.swift
    const unlisten = getCurrentWindow().onFocusChanged(({ payload }) => { if (payload) refresh(); });
    return () => { unlisten.then((f) => f()); };
  }, []);
  const label = (v: boolean | null | undefined) => (v == null ? "Inconnu" : v ? "Autorisé" : "Refusé");
  return (
    <div className="stack">
      <div className="cards">
        <Card label="Lecture par l'app" value={label(report?.app)} tone={report?.app ? "ok" : "warn"} />
        <Card label="Lecture par une commande lancée" value={label(report?.child)} tone={report?.child ? "ok" : "warn"}
              hint="C'est ce qui compte pour mo et brew" />
      </div>
      <p>Fichier testé : <code>{report?.probe ?? "aucun fichier protégé trouvé"}</code></p>
      {report?.childOutput && <pre className="output">{report.childOutput}</pre>}
      <div className="row">
        <button className="primary" onClick={() => ipc.openFdaSettings()}>Ouvrir Réglages Système</button>
        <button onClick={refresh}>Revérifier</button>
      </div>
      <p className="hint">Teste deux fois : sans autorisation (deux « Refusé »), puis après avoir ajouté Octopus POC.app dans la liste (deux « Autorisé »). En <code>tauri dev</code>, c'est le Terminal qui est vu comme responsable : fais ce test avec l'app construite.</p>
    </div>
  );
}

// Composants ---------------------------------------------------------------------------

function Card({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "ok" | "warn" }) {
  return (
    <div className={`card ${tone ?? ""}`}>
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {hint && <div className="card-hint">{hint}</div>}
    </div>
  );
}
