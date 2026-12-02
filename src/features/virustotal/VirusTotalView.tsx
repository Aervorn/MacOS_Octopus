import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { Bug, CalendarDays, Clock, CloudUpload, ExternalLink, FilePlus, KeyRound, List, RotateCw, Sun, X } from "lucide-react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import { fileIcon, useIcons } from "../../lib/icons";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner, LevelBar } from "../../ui/Card";
import { Ring } from "../../ui/Ring";
import { Sheet } from "../../ui/Sheet";
import { POLL_EVERY, permalink, useVirusTotal, verdict, vtApi, type Item, type Quota, type Quotas, type Report } from "./api";

const SIGN_UP_URL = "https://www.virustotal.com/gui/join-us";
const KEY_URL = "https://www.virustotal.com/gui/my-apikey";

type Tr = (key: string, ...args: (string | number)[]) => string;

const fileName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** VirusTotal : empreinte des fichiers, rapport des antivirus, envoi sur demande. */
export function VirusTotalView() {
  const { tr } = useTr();
  const [keySaved, setKeySaved] = useState<boolean | null>(null);
  const [editingKey, setEditingKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { vtApi.keySaved().then(setKeySaved).catch((e) => { setKeySaved(false); setError(String(e)); }); }, []);

  if (keySaved === null) return <div className="page"><p className="loading">{tr("Chargement")}</p></div>;
  if (!keySaved || editingKey) {
    return <KeySetup replacing={keySaved} onSaved={() => { setKeySaved(true); setEditingKey(false); }} onCancel={keySaved ? () => setEditingKey(false) : undefined} />;
  }
  return (
    <Scanner error={error} setError={setError} onChangeKey={() => setEditingKey(true)}
      onDeleteKey={async () => {
        try { await vtApi.keyDelete(); setKeySaved(false); } catch (e) { setError(String(e)); }
      }} />
  );
}

/** Première fois : où trouver la clé gratuite, et ce qu'elle permet. */
function KeySetup({ replacing, onSaved, onCancel }: { replacing: boolean; onSaved: () => void; onCancel?: () => void }) {
  const { tr } = useTr();
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    try { await vtApi.keySet(key); onSaved(); } catch (e) { setError(tr(String(e))); }
    setSaving(false);
  };

  return (
    <div className="page">
      <div className="empty-state big vt-setup">
        <KeyRound size={36} aria-hidden="true" />
        <strong>{replacing ? tr("Changer la clé API VirusTotal") : tr("Une clé API VirusTotal est nécessaire")}</strong>
        <p>{tr("Elle est gratuite : crée un compte sur VirusTotal, puis copie la clé affichée dans ton profil (API Key). Octopus la garde dans le Trousseau de macOS.")}</p>
        <p className="muted small">{tr("L'API gratuite permet 4 requêtes par minute et 500 par jour, pour un usage personnel et non commercial.")}</p>
        <div className="toolbar vt-key-row">
          <input className="input mono grow" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={tr("Clé API (64 caractères)")}
            aria-label={tr("Clé API")} spellCheck={false} autoComplete="off" onKeyDown={(e) => { if (e.key === "Enter" && key.trim()) save(); }} />
          <button className="button primary" disabled={!key.trim() || saving} onClick={save}>{tr("Enregistrer")}</button>
          {onCancel && <button className="button" onClick={onCancel}>{tr("Annuler")}</button>}
        </div>
        {error && <p className="danger small" role="alert">{error}</p>}
        <p className="small">
          <button className="link-button" onClick={() => openUrl(SIGN_UP_URL).catch(() => {})}>{tr("Créer un compte")}</button>
          {" · "}
          <button className="link-button" onClick={() => openUrl(KEY_URL).catch(() => {})}>{tr("Afficher ma clé API")}</button>
        </p>
      </div>
    </div>
  );
}

function Scanner({ error, setError, onChangeKey, onDeleteKey }: {
  error: string | null; setError: (e: string | null) => void; onChangeKey: () => void; onDeleteKey: () => void;
}) {
  const { tr } = useTr();
  const { items, add, remove, clear, recheck, upload } = useVirusTotal();
  const [dragging, setDragging] = useState(false);
  const [details, setDetails] = useState<Item | null>(null);
  const [uploading, setUploading] = useState<Item | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);
  const icons = useIcons(items.map((i) => fileIcon(i.path)), 22);

  // Glisser-déposer de fichiers (ou d'apps) sur la fenêtre
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over" || event.payload.type === "enter") setDragging(true);
      else if (event.payload.type === "leave") setDragging(false);
      else if (event.payload.type === "drop") {
        setDragging(false);
        if (event.payload.paths.length) add(event.payload.paths);
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, [add]);

  const choose = async () => {
    const chosen = await open({ multiple: true, directory: false });
    const paths = Array.isArray(chosen) ? chosen : typeof chosen === "string" ? [chosen] : [];
    if (paths.length) add(paths);
  };

  const pending = items.filter((i) => !["found", "unknown", "error"].includes(i.state)).length;
  const finished = items.length - pending;

  // Quotas : à l'ouverture, puis quand la file se vide (chaque lecture coûte une requête)
  const [quotas, setQuotas] = useState<Quotas | null>(null);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const loadQuotas = async () => {
    setQuotaLoading(true);
    try { setQuotas(await vtApi.quotas()); setQuotaError(null); } catch (e) { setQuotaError(String(e)); }
    setQuotaLoading(false);
  };
  const idle = pending === 0;
  useEffect(() => { if (idle) loadQuotas(); }, [idle]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`page fill ${dragging ? "dragging" : ""}`}>
      <div className="toolbar wrap">
        <button className="button primary" onClick={choose}><FilePlus size={14} aria-hidden="true" />{tr("Choisir des fichiers…")}</button>
        <span className="muted small">{tr("ou dépose-les sur la fenêtre. Seule l'empreinte du fichier est envoyée.")}</span>
        <span className="grow" />
        {finished > 0 && <button className="button" onClick={clear}>{tr("Effacer les résultats")}</button>}
      </div>
      <QuotaStrip quotas={quotas} error={quotaError} loading={quotaLoading} onRefresh={loadQuotas} tr={tr} />
      {error && <ErrorBanner message={tr(error)} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {pending > 1 && <div className="notice">{tr("{{0}} fichiers en attente : VirusTotal accepte une requête toutes les 15 secondes avec une clé gratuite.", pending)}</div>}

      {items.length === 0 ? (
        <div className="scan-choices">
          <Bug size={40} aria-hidden="true" className="muted" />
          <h2>{tr("Dépose des fichiers ici")}</h2>
          <p className="muted">{tr("Octopus calcule l'empreinte de chaque fichier et demande à VirusTotal ce qu'en pensent plus de 70 antivirus. Pour une app, c'est son programme principal qui est vérifié.")}</p>
          <button className="button primary" onClick={choose}>{tr("Choisir des fichiers…")}</button>
        </div>
      ) : (
        <div className="table-wrap scroll">
          <table className="table vt-table">
            <thead><tr><th>{tr("Fichier")}</th><th>{tr("Résultat")}</th><th>{tr("Dernière analyse")}</th><th /></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="item-cell wide">
                      {icons.get(fileIcon(item.path)) ? <img src={icons.get(fileIcon(item.path))!} width={22} height={22} alt="" /> : <span className="item-cell-icon"><Bug size={16} /></span>}
                      <div className="item-cell-text">
                        <span className="name" title={item.path}>{fileName(item.path)}</span>
                        <span className="muted small path" title={item.file ?? item.path}>{tilde(item.path)}{item.size != null ? ` · ${fmt.bytes(item.size)}` : ""}</span>
                      </div>
                    </div>
                  </td>
                  <td><ItemStatus item={item} tr={tr} /></td>
                  <td className="muted small">{item.report?.lastAnalysis ? fmt.relativeDay(new Date(item.report.lastAnalysis * 1000)) : "—"}</td>
                  <td className="num">
                    <div className="vt-actions">
                    {item.state === "found" && <button className="button small" onClick={() => setDetails(item)}><List size={13} aria-hidden="true" />{tr("Détails")}</button>}
                    {item.state === "unknown" && <button className="button small" onClick={() => setUploading(item)}><CloudUpload size={13} aria-hidden="true" />{tr("Envoyer à VirusTotal…")}</button>}
                    {(item.state === "error" || item.state === "found") && (
                      <button className="icon-button" title={tr("Vérifier à nouveau")} aria-label={tr("Vérifier à nouveau")} onClick={() => recheck(item.id)}><RotateCw size={14} /></button>
                    )}
                    {item.sha256 && item.state !== "unknown" && (
                      <button className="icon-button" title={tr("Ouvrir sur VirusTotal")} aria-label={tr("Ouvrir sur VirusTotal")} onClick={() => openUrl(permalink(item.sha256!)).catch(() => {})}><ExternalLink size={14} /></button>
                    )}
                    <button className="icon-button" title={item.state === "uploading" ? tr("Annuler l'envoi") : tr("Retirer de la liste")}
                      aria-label={item.state === "uploading" ? tr("Annuler l'envoi") : tr("Retirer de la liste")} onClick={() => remove(item.id)}><X size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <footer className="vt-footer muted small">
        <KeyRound size={13} aria-hidden="true" />
        <span className="grow">{tr("Clé API enregistrée dans le Trousseau. L'API gratuite accepte en plus 4 requêtes par minute au plus.")}</span>
        <button className="link-button small" onClick={onChangeKey}>{tr("Changer la clé…")}</button>
        <button className="link-button small" onClick={() => setDeletingKey(true)}>{tr("Supprimer la clé")}</button>
      </footer>

      <Sheet open={details !== null} title={details ? fileName(details.path) : ""} onClose={() => setDetails(null)}
        actions={details?.sha256 ? <>
          <button className="button" onClick={() => openUrl(permalink(details.sha256!)).catch(() => {})}><ExternalLink size={14} aria-hidden="true" />{tr("Ouvrir sur VirusTotal")}</button>
          <button className="button" onClick={() => revealItemInDir(details.path).catch(() => {})}>{tr("Finder")}</button>
        </> : undefined}>
        {details?.report && <ReportDetails item={details} report={details.report} tr={tr} />}
      </Sheet>

      <ConfirmDialog open={uploading !== null} title={tr("Envoyer « {{0}} » à VirusTotal ?", uploading ? fileName(uploading.path) : "")}
        message={tr("VirusTotal ne connaît pas encore ce fichier. Une fois envoyé, il est partagé avec les partenaires de VirusTotal et ses clients payants, qui peuvent le télécharger. N'envoie pas de document personnel ou confidentiel.\n\nL'analyse prend en général une à quelques minutes.")}
        confirmLabel={tr("Envoyer")} onConfirm={() => { const i = uploading!; setUploading(null); upload(i.id); }} onCancel={() => setUploading(null)} />
      <ConfirmDialog open={deletingKey} title={tr("Supprimer la clé API ?")}
        message={tr("Elle est retirée du Trousseau. Tu pourras la retrouver dans ton profil VirusTotal.")}
        confirmLabel={tr("Supprimer")} onConfirm={() => { setDeletingKey(false); onDeleteKey(); }} onCancel={() => setDeletingKey(false)} />
    </div>
  );
}

function ItemStatus({ item, tr }: { item: Item; tr: Tr }) {
  switch (item.state) {
    case "hashing": return <span className="muted small"><span className="spinner dark" /> {tr("Calcul de l'empreinte…")}</span>;
    case "waiting": return <span className="muted small" title={tr("File d'Octopus : VirusTotal n'accepte qu'une requête toutes les 15 secondes avec une clé gratuite.")}>{tr("En attente de son tour")}</span>;
    case "checking": return <span className="muted small"><span className="spinner dark" /> {tr("Interrogation de VirusTotal…")}</span>;
    case "uploading": return <UploadStatus item={item} tr={tr} />;
    case "analyzing": return <ScanStatus item={item} tr={tr} />;
    case "unknown": return <span className="pill">{tr("Inconnu de VirusTotal")}</span>;
    case "error": return <span className="danger small vt-error" title={item.error}>{tr(item.error ?? "Erreur")}</span>;
    case "found": {
      const { stats } = item.report!;
      const { total, level } = verdict(stats);
      if (level === "danger") return <span className="pill danger">{tr("{{0}} antivirus sur {{1}} le détectent", stats.malicious, total)}</span>;
      if (level === "warn") return <span className="pill warn">{tr("{{0}} antivirus sur {{1}} le jugent suspect", stats.suspicious, total)}</span>;
      return <span className="pill ok">{tr("Aucune détection ({{0}} antivirus)", total)}</span>;
    }
  }
}

/** « 1 min 05 s », « 42 s » */
function shortDuration(seconds: number, tr: Tr) {
  const s = Math.max(0, Math.round(seconds));
  return s >= 60 ? tr("{{0}} min {{1}} s", Math.floor(s / 60), String(s % 60).padStart(2, "0")) : tr("{{0}} s", s);
}

/** Rafraîchit le composant chaque seconde (comptes à rebours). */
function useSecondTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
}

/** Envoi : attente de la limite, puis barre, pourcentage, vitesse et temps restant (mesurés par curl, chaque seconde). */
function UploadStatus({ item, tr }: { item: Item; tr: Tr }) {
  useSecondTick();
  const p = item.progress;
  const wait = item.waitUntil ? (item.waitUntil - Date.now()) / 1000 : 0;
  if (wait > 0.5) {
    return (
      <div className="vt-progress">
        <span className="small"><span className="spinner dark" /> {tr("Envoi dans {{0}}", shortDuration(wait, tr))}</span>
        <span className="muted small">{tr("VirusTotal n'accepte qu'une requête toutes les 15 secondes avec une clé gratuite.")}</span>
      </div>
    );
  }
  if (!p || (p.sent === 0 && p.percent === 0)) {
    return <span className="muted small"><span className="spinner dark" /> {tr("Préparation de l'envoi…")}</span>;
  }
  if (p.percent >= 100) {
    return <span className="muted small"><span className="spinner dark" /> {tr("Fichier envoyé, VirusTotal le reçoit…")}</span>;
  }
  return (
    <div className="vt-progress">
      <span className="small">{tr("Envoi : {{0}} %", p.percent)}<span className="muted"> · {fmt.bytes(p.sent)} / {fmt.bytes(p.total)}</span></span>
      <LevelBar fraction={p.percent / 100} color="var(--accent)" />
      <span className="muted small">{p.speed > 0 ? `${fmt.bytes(p.speed)}/s` : ""}{p.eta != null ? ` · ${tr("reste {{0}}", shortDuration(p.eta, tr))}` : ""}</span>
    </div>
  );
}

/** Analyse : file d'attente, puis antivirus qui ont répondu ; compte à rebours avant la prochaine vérification. */
function ScanStatus({ item, tr }: { item: Item; tr: Tr }) {
  useSecondTick();
  const scan = item.scan;
  const left = item.nextPoll ? (item.nextPoll - Date.now()) / 1000 : 0;
  // État lu chez VirusTotal (« queued », « in-progress »), pas supposé
  const label = !scan
    ? tr("Fichier envoyé : lecture de l'état chez VirusTotal…")
    : scan.done > 0
      ? tr("Analyse : {{0}} antivirus ont répondu", scan.done)
      : scan.status === "queued"
        ? tr("En file d'attente chez VirusTotal")
        : tr("Analyse en cours chez VirusTotal");
  return (
    <div className="vt-progress">
      <span className="small"><span className="spinner dark" /> {label}
        {scan && scan.malicious > 0 && <span className="danger"> · {tr("{{0}} détection(s) déjà", scan.malicious)}</span>}
      </span>
      {scan && scan.done > 0 && <LevelBar fraction={Math.min(1, scan.done / 70)} color="var(--accent)" />}
      <span className="muted small">{left > 1 ? tr("Nouvelle vérification dans {{0}}", shortDuration(left, tr)) : tr("Vérification…")}
        {" · "}{tr("toutes les {{0}} s (limite de l'API gratuite)", POLL_EVERY / 1000)}</span>
    </div>
  );
}

/** Quotas du compte VirusTotal : heure, jour, mois (comme l'app VirusTotal for macOS). */
function QuotaStrip({ quotas, error, loading, onRefresh, tr }: {
  quotas: Quotas | null; error: string | null; loading: boolean; onRefresh: () => void; tr: Tr;
}) {
  const one = (label: string, Icon: typeof Clock, q: Quota | null) => {
    const fraction = q && q.allowed > 0 ? q.used / q.allowed : null;
    return (
      <div className="vt-quota" key={label}>
        <Icon size={16} aria-hidden="true" className="muted" />
        <div className="item-cell-text">
          <span className="small">{label}</span>
          <strong className="small">{q ? `${fmt.integer(q.used)} / ${fmt.integer(q.allowed)}` : "—"}</strong>
        </div>
        <Ring fraction={fraction} size={34} thickness={5} color={fmt.levelColor(fraction ?? 0)} value="" label={label} />
      </div>
    );
  };
  return (
    <div className="vt-quotas">
      <span className={`vt-service ${error ? "down" : quotas ? "up" : ""}`} title={error ? tr(error) : undefined}>
        <span className="dot" />{error ? tr("Service indisponible") : quotas ? tr("Service disponible") : tr("Connexion…")}
      </span>
      {one(tr("Cette heure"), Clock, quotas?.hourly ?? null)}
      {one(tr("Aujourd'hui"), Sun, quotas?.daily ?? null)}
      {one(tr("Ce mois-ci"), CalendarDays, quotas?.monthly ?? null)}
      <button className="icon-button" onClick={onRefresh} disabled={loading} title={tr("Actualiser les quotas")} aria-label={tr("Actualiser les quotas")}>
        {loading ? <span className="spinner dark" /> : <RotateCw size={14} />}
      </button>
    </div>
  );
}

const CATEGORY: Record<string, string> = {
  malicious: "Malveillant", suspicious: "Suspect", undetected: "Rien détecté", harmless: "Sain",
  "type-unsupported": "Type non pris en charge", timeout: "Délai dépassé", "confirmed-timeout": "Délai dépassé", failure: "Échec",
};

function ReportDetails({ item, report, tr }: { item: Item; report: Report; tr: Tr }) {
  const { total, level } = verdict(report.stats);
  const date = (s: number | null) => (s ? fmt.dateTime(new Date(s * 1000)) : "—");
  return (
    <div className="vt-report">
      <p className={`vt-verdict ${level}`}>
        {level === "danger" ? tr("{{0}} antivirus sur {{1}} le détectent", report.stats.malicious, total)
          : level === "warn" ? tr("{{0}} antivirus sur {{1}} le jugent suspect", report.stats.suspicious, total)
          : tr("Aucune détection ({{0}} antivirus)", total)}
      </p>
      {item.file && item.file !== item.path && <p className="muted small">{tr("Programme vérifié : {{0}}", tilde(item.file))}</p>}
      <div className="info-facts">
        <div><span>{tr("Type")}</span><strong>{report.typeDescription ?? "—"}</strong></div>
        <div><span>{tr("Taille")}</span><strong>{fmt.bytes(report.size ?? item.size)}</strong></div>
        <div><span>{tr("Dernière analyse")}</span><strong>{date(report.lastAnalysis)}</strong></div>
        <div><span>{tr("Vu pour la première fois")}</span><strong>{date(report.firstSeen)}</strong></div>
        <div><span>{tr("Envois")}</span><strong>{report.timesSubmitted ?? "—"}</strong></div>
        <div><span>{tr("Réputation")}</span><strong>{report.reputation ?? "—"}</strong></div>
      </div>
      {report.tags.length > 0 && <div className="chips">{report.tags.map((t) => <span key={t} className="pill">{t}</span>)}</div>}
      <p className="mono small muted selectable">SHA-256 {report.sha256}</p>
      <table className="table vt-engines">
        <thead><tr><th>{tr("Antivirus")}</th><th>{tr("Verdict")}</th><th>{tr("Menace")}</th></tr></thead>
        <tbody>
          {report.engines.map((e) => (
            <tr key={e.name} className={e.category === "malicious" ? "vt-hit" : e.category === "suspicious" ? "vt-suspect" : ""}>
              <td>{e.name}</td>
              <td>{CATEGORY[e.category] ? tr(CATEGORY[e.category]) : e.category}</td>
              <td className="mono small">{e.result ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
