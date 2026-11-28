import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { launchCommand } from "../../lib/launch";
import { useText } from "../../lib/text";
import { useSession } from "../../terminal/session";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { SymbolIcon } from "../../ui/Icon";
import { levelColor, securityApi, summarize, type Check, type PendingUpdate } from "./api";

// Réponse d'Apple gardée 15 minutes entre deux passages dans l'onglet
let cachedUpdates: { at: number; updates: PendingUpdate[] } | null = null;

/** Vérifications de sécurité inspirées de SilentKnight (portage de SecurityView.swift). */
export function SecurityView() {
  const { tr } = useTr();
  const { security, securityLoading, refreshSecurity, selection } = useApp();
  const { running, start } = useSession();
  const [updates, setUpdates] = useState<PendingUpdate[] | null>(cachedUpdates && Date.now() - cachedUpdates.at < 15 * 60_000 ? cachedUpdates.updates : null);
  const [listing, setListing] = useState(false);
  const [updatesError, setUpdatesError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<PendingUpdate | null>(null);

  // Vérifiées à l'ouverture de la vue, comme dans l'app Swift
  useEffect(() => { refreshSecurity(); }, [refreshSecurity]);

  const listUpdates = async () => {
    setListing(true);
    setUpdatesError(null);
    try {
      const list = await securityApi.updates();
      cachedUpdates = { at: Date.now(), updates: list };
      setUpdates(list);
    } catch (e) {
      setUpdatesError(String(e));
    }
    setListing(false);
  };
  useEffect(() => { if (!updates) listUpdates(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (title: string, action: string, label?: string) =>
    start(title, selection, launchCommand("security_run", { action, label: label ?? null }), () => { refreshSecurity(); });

  const summary = security ? summarize(security.checks) : null;
  return (
    <div className="page">
      <div className="toolbar">
        {summary && (
          <span className="security-summary" style={{ color: levelColor(summary.overall) }}>
            {summary.problems === 0 ? tr("Tout est au vert") : summary.problems === 1 ? tr("1 point à vérifier") : tr("{{0}} points à vérifier", summary.problems)}
          </span>
        )}
        <span className="grow" />
        <button className="button" disabled={running} onClick={() => run("sudo xprotect check", "xprotectCheck")}>{tr("Vérifier sur iCloud")}</button>
        <button className="button" disabled={running} onClick={() => run("sudo xprotect update", "xprotectUpdate")}>{tr("Mettre à jour XProtect")}</button>
        <button className="button" onClick={refreshSecurity} disabled={securityLoading}><RefreshCw size={14} aria-hidden="true" />{tr("Tout vérifier")}</button>
      </div>

      {!security && <p className="loading">{tr("Vérification en cours…")}</p>}
      {security && (
        <div className="check-grid">
          {security.checks.map((check) => <CheckCard key={check.id} check={check} />)}
        </div>
      )}

      <section className="settings-group">
        <div className="toolbar">
          <h2 className="settings-title grow">{tr("Mises à jour en attente")}</h2>
          {listing && <span className="spinner dark" aria-label={tr("Chargement")} />}
          <button className="button" onClick={listUpdates} disabled={listing}>{updates === null ? tr("Rechercher") : tr("Rechercher à nouveau")}</button>
        </div>
        {listing && !updates && <p className="muted">{tr("Interrogation du serveur d'Apple : souvent 10 à 60 secondes.")}</p>}
        {updatesError && <ErrorBanner message={updatesError} />}
        {updates?.length === 0 && <p className="muted">{tr("Aucune mise à jour en attente.")}</p>}
        {updates && updates.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {updates.map((u) => (
                  <tr key={u.label}>
                    <td><strong>{u.title}</strong>{u.version && <span className="muted"> · {u.version}</span>}{u.needsRestart && <span className="pill">{tr("Redémarrage")}</span>}</td>
                    <td className="num">
                      {u.isMacOs
                        ? <button className="button small" onClick={() => openUrl("x-apple.systempreferences:com.apple.Software-Update-Settings.extension")}>{tr("Réglages Système")}</button>
                        : <button className="button small primary" disabled={running} onClick={() => setInstalling(u)}>{tr("Installer")}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={installing !== null}
        title={tr("Installer « {{0}} » ?", installing?.title ?? "")}
        message={tr("L'installation se fait dans le terminal, avec ton mot de passe ou Touch ID.")}
        confirmLabel={tr("Installer")}
        onConfirm={() => { const u = installing!; setInstalling(null); run(`softwareupdate --install ${u.label}`, "install", u.label); }}
        onCancel={() => setInstalling(null)}
      />
    </div>
  );
}

function CheckCard({ check }: { check: Check }) {
  const { text, line } = useText();
  const color = levelColor(check.level);
  return (
    <article className="card check-card" style={{ "--level": color } as React.CSSProperties}>
      <div className="check-head">
        <span className="check-icon"><SymbolIcon symbol={check.symbol} size={17} /></span>
        <span className="card-title">{text(check.title)}</span>
      </div>
      <strong className="check-value" style={{ color }}>{text(check.value)}</strong>
      {check.detail.map((parts, i) => <p key={i} className="muted small pre-line">{line(parts)}</p>)}
    </article>
  );
}
