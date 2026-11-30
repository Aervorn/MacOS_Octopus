import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { AppWindow, ShieldAlert, ShieldCheck, ShieldX, Terminal } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import * as fmt from "../../lib/format";
import { launchCommand } from "../../lib/launch";
import { useSession } from "../../terminal/session";
import { Card, ErrorBanner, ValueRow } from "../../ui/Card";
import { ENTITLEMENT_NAMES, PRIVACY_NAMES, SENSITIVE, verdict, verdictTitle, type AppReport } from "./model";

/** Inspecteur d'app (portage de AppInspectorView.swift) : glisser une app ou la choisir. */
export function InspectorView() {
  const { tr } = useTr();
  const selection = useApp((s) => s.selection);
  const { running, start } = useSession();
  const [report, setReport] = useState<AppReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const inspect = async (path: string) => {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      setReport(await invoke<AppReport>("inspect_app", { path }));
    } catch (e) {
      setError(String(e));
    }
    setLoading(false);
  };

  // App choisie ou déposée sur la page de la section Sécurité
  useEffect(() => {
    const path = useApp.getState().pendingInspect;
    if (path) {
      useApp.setState({ pendingInspect: null });
      inspect(path);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Glisser-déposer d'une app sur la fenêtre
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over" || event.payload.type === "enter") setDragging(true);
      else if (event.payload.type === "leave") setDragging(false);
      else if (event.payload.type === "drop") {
        setDragging(false);
        const app = event.payload.paths.find((p) => p.endsWith(".app"));
        if (app) inspect(app);
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async () => {
    const chosen = await open({ multiple: false, directory: false, defaultPath: "/Applications", filters: [{ name: "Apps", extensions: ["app"] }] });
    if (typeof chosen === "string") inspect(chosen);
  };

  const removeQuarantine = async () => {
    if (!report) return;
    try {
      await invoke("inspector_remove_quarantine", { path: report.path });
      setMessage(tr("Attribut de quarantaine retiré."));
      inspect(report.path);
    } catch (e) {
      setError(String(e));
    }
  };

  if (!report) {
    return (
      <div className={`page drop-zone ${dragging ? "dragging" : ""}`}>
        {error && <ErrorBanner message={error} />}
        <div className="scan-choices">
          <AppWindow size={40} aria-hidden="true" className="muted" />
          <h2>{loading ? tr("Analyse de l'app…") : tr("Dépose une app ici")}</h2>
          <p className="muted">{tr("Qui l'a signée, si Apple l'a notarisée, ce qu'elle a le droit de faire.")}</p>
          <button className="button primary" onClick={choose} disabled={loading}>{tr("Choisir une app…")}</button>
        </div>
      </div>
    );
  }

  const v = verdict(report);
  const VerdictIcon = v === "trusted" ? ShieldCheck : v === "caution" ? ShieldAlert : ShieldX;
  const sig = report.signature;
  const signer = !sig ? "—" : sig.kind === "developerId" ? sig.name
    : sig.kind === "development" ? tr("{{0}} (développement)", sig.name)
    : sig.kind === "selfSigned" ? tr("{{0}} (certificat personnel)", sig.name)
    : tr({ apple: "Apple", appStore: "Mac App Store", adHoc: "Signature locale (ad hoc)", unsigned: "Non signée", unknown: "Inconnue" }[sig.kind]);
  const gk = report.gatekeeper;
  const gatekeeper = !gk ? "—" : gk.kind === "rejected" ? tr("Refusée ({{0}})", gk.reason ?? tr("signature non reconnue"))
    : tr({ notarized: "Notarisée par Apple", developerId: "Developer ID, non notarisée", appStore: "Mac App Store", apple: "Système Apple", unknown: "Inconnu" }[gk.kind]);
  const yes = (b: boolean) => (b ? tr("Oui") : tr("Non"));
  const sandboxed = report.entitlements.some((e) => e.key === "com.apple.security.app-sandbox" && e.value === "true");

  return (
    <div className={`page ${dragging ? "dragging" : ""}`}>
      {error && <ErrorBanner message={error} />}
      {message && <div className="notice">{message}</div>}
      <header className={`verdict verdict-${v}`}>
        <VerdictIcon size={30} aria-hidden="true" />
        <div className="grow">
          <h2>{report.name}{report.version && <span className="muted"> {report.version}</span>}</h2>
          <p>{tr(verdictTitle(report))}</p>
        </div>
        <button className="button" onClick={choose}>{tr("Choisir une autre app…")}</button>
        <button className="button" disabled={running} onClick={() => start(tr("Vérifications de {{0}}", report.name), selection, launchCommand("inspector_terminal", { path: report.path }))}>
          <Terminal size={14} aria-hidden="true" />{tr("Vérifier dans le terminal")}
        </button>
        <button className="button" onClick={() => revealItemInDir(report.path)}>{tr("Finder")}</button>
      </header>

      <div className="card-grid">
        <Card title={tr("Signature")}>
          <ValueRow label={tr("Signataire")} value={signer} />
          {report.teamId && <ValueRow label={tr("Équipe")} value={<span className="mono">{report.teamId}</span>} />}
          <ValueRow label={tr("Signature valide")} value={report.signatureValid == null ? "—" : yes(report.signatureValid)} />
          {report.signatureError && <span className="danger small">{report.signatureError}</span>}
          <ValueRow label={tr("Exécution renforcée")} value={yes(report.hardenedRuntime)} />
          {report.signedAt && <ValueRow label={tr("Horodatage")} value={report.signedAt} />}
        </Card>
        <Card title={tr("Gatekeeper")}>
          <ValueRow label={tr("Verdict")} value={gatekeeper} />
          <ValueRow label={tr("Bac à sable")} value={yes(sandboxed)} />
          <ValueRow label={tr("Mac App Store")} value={yes(report.isFromAppStore)} />
          <ValueRow label={tr("Quarantaine")} value={report.quarantine
            ? [report.quarantine.agent, report.quarantine.date ? new Date(report.quarantine.date * 1000).toLocaleDateString() : null].filter(Boolean).join(" · ") || tr("Oui")
            : tr("Non")} />
          {report.quarantine && <button className="button small" onClick={removeQuarantine}>{tr("Retirer la quarantaine")}</button>}
        </Card>
        <Card title={tr("Identité")}>
          <ValueRow label={tr("Identifiant")} value={<span className="mono">{report.bundleId ?? "—"}</span>} />
          <ValueRow label={tr("macOS minimum")} value={report.minimumSystem ?? "—"} />
          <ValueRow label={tr("Architectures")} value={report.architectures.join(", ") || "—"} />
          <ValueRow label={tr("Taille")} value={fmt.bytes(report.sizeBytes)} />
        </Card>
        <Card title={tr("Droits (entitlements)")}>
          {report.entitlements.length === 0 && <span className="muted">{tr("Aucun droit déclaré : pas de bac à sable")}</span>}
          {report.entitlements.map((e) => (
            <div key={e.key} className="entitlement" title={e.key}>
              <span className={SENSITIVE.has(e.key) ? "warn" : ""}>{ENTITLEMENT_NAMES[e.key] ? tr(ENTITLEMENT_NAMES[e.key]) : <span className="mono small">{e.key}</span>}</span>
              <span className="muted small">{e.value === "true" ? tr("oui") : e.value === "false" ? tr("non") : e.value}</span>
            </div>
          ))}
        </Card>
        <Card title={tr("Vie privée")}>
          {report.privacyUsages.length === 0 && <span className="muted">{tr("Aucune demande d'accès déclarée")}</span>}
          {report.privacyUsages.map((u) => (
            <div key={u.key} className="entitlement"><strong>{PRIVACY_NAMES[u.key] ? tr(PRIVACY_NAMES[u.key]) : u.key}</strong><span className="muted small">{u.value}</span></div>
          ))}
        </Card>
        <Card title={tr("Composants")}>
          <ValueRow label={tr("Éléments de connexion")} value={report.loginItems.join(", ") || "—"} />
          <ValueRow label={tr("Services d'arrière-plan")} value={report.launchServices.join(", ") || "—"} />
          <ValueRow label={tr("Extensions système")} value={report.systemExtensions.join(", ") || "—"} />
          <ValueRow label={tr("Frameworks")} value={String(report.frameworkCount)} />
          <ValueRow label={tr("Mises à jour Sparkle")} value={yes(report.usesSparkle)} />
        </Card>
      </div>
    </div>
  );
}
