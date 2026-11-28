import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, Radar, RefreshCw, Router } from "lucide-react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import { useSettings } from "../../lib/settings";
import { ErrorBanner } from "../../ui/Card";

type Device = { ip: string; mac: string; interface: string; name: string | null; vendor: string | null; privateMac: boolean; isGateway: boolean; services: string[]; bonjourName: string | null };
type Diagnostic = { arpLines: number; arpError: string | null; interface: string | null; gatewayReachable: boolean | null; udpError: string | null; arpCode: number | null; arpSample: string | null; netstatLines: number; admin: boolean };
type Lan = { devices: Device[]; diagnostic: Diagnostic; ouiDate: number | null };

/** Appareils vus par le Mac sur le réseau local (table ARP), avec leur nom et leur fabricant. */
export function DevicesTab() {
  const { tr } = useTr();
  const [lan, setLan] = useState<Lan | null>(null);
  const [busy, setBusy] = useState<"read" | "scan" | "vendors" | "admin" | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const needsAdmin = useSettings((s) => s.lanNeedsAdmin);
  const setNeedsAdmin = useSettings((s) => s.setLanNeedsAdmin);

  const load = async (scan: boolean, admin = false) => {
    setBusy(admin ? "admin" : scan ? "scan" : "read");
    setError(null);
    try {
      const result = await invoke<Lan>("network_devices", { scan, admin });
      setLan(result);
      // Les droits administrateur ont suffi : les prochaines analyses les demandent directement
      if (admin && result.devices.length > 0) setNeedsAdmin(true);
    } catch (e) {
      setError(String(e));
    }
    setBusy(null);
  };
  // Sans droits, la liste serait vide : on attend que l'utilisateur lance l'analyse
  useEffect(() => { if (!needsAdmin) load(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const vendors = async () => {
    setBusy("vendors");
    setMessage(null);
    try {
      const count = await invoke<number>("network_download_vendors");
      setMessage(tr("Base des fabricants téléchargée ({{0}} préfixes).", fmt.integer(count)));
      setBusy(null);
      await load(false);
    } catch (e) {
      setError(String(e));
      setBusy(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (lan?.devices ?? []).filter((d) => !q || [d.ip, d.mac, d.name ?? "", d.vendor ?? "", d.bonjourName ?? "", ...d.services.map((x) => tr(x))].some((t) => t.toLowerCase().includes(q)));
  }, [lan, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const vendorText = (d: Device) => {
    if (d.privateMac) return <span className="muted" title={tr("L'appareil utilise une adresse MAC aléatoire (iPhone, Android…) : son fabricant ne peut pas être connu.")}>{tr("Adresse privée")}</span>;
    if (d.vendor) return d.vendor;
    return <span className="muted">{lan?.ouiDate ? tr("Inconnu") : "—"}</span>;
  };

  return (
    <div className="settings-group fill-column">
      <div className="toolbar wrap">
        <button className="button primary" onClick={() => load(true, needsAdmin)} disabled={busy !== null} title={needsAdmin ? tr("Touch ID ou ton mot de passe te seront demandés.") : undefined}>{busy === "scan" || busy === "admin" ? <span className="spinner" /> : <Radar size={14} aria-hidden="true" />}{busy === "scan" || busy === "admin" ? tr("Analyse du réseau…") : tr("Analyser le réseau")}</button>
        {!needsAdmin && <button className="button" onClick={() => load(false)} disabled={busy !== null}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>}
        <span className="grow" />
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Nom, adresse, fabricant")} aria-label={tr("Rechercher")} />
      </div>
      {needsAdmin && !lan && <div className="notice">{tr("Sur ce Mac, macOS ne montre la liste des appareils qu'avec les droits administrateur : « Analyser le réseau » te demandera Touch ID ou ton mot de passe.")}</div>}
      <p className="muted small">{tr("Les appareils qui ont échangé avec le Mac récemment. « Analyser le réseau » contacte chaque adresse du sous-réseau pour faire apparaître les autres, et écoute les annonces Bonjour pour les nommer (quelques secondes).")}</p>
      {lan && !lan.ouiDate && (
        <div className="notice notice-row">
          <span>{tr("Pour afficher le fabricant de chaque appareil, Octopus peut télécharger la liste publique de l'IEEE (environ 3 Mo). Les adresses de tes appareils ne sont envoyées nulle part.")}</span>
          <button className="button small" onClick={vendors} disabled={busy !== null}>{busy === "vendors" ? <span className="spinner dark" /> : <Download size={13} aria-hidden="true" />}{tr("Télécharger")}</button>
        </div>
      )}
      {error && <ErrorBanner message={error} onRetry={() => setError(null)} retryLabel={tr("Fermer")} />}
      {message && <div className="notice">{message}</div>}
      {!lan && !error && !needsAdmin && <p className="loading">{tr("Chargement")}</p>}
      {lan && filtered.length === 0 && <p className="empty-state">{tr("Aucun appareil")}</p>}
      {lan && lan.devices.length === 0 && !lan.diagnostic.admin && (
        <div className="notice">
          <p>{tr("macOS cache la liste des appareils à Octopus. Tu peux la lire avec les droits administrateur (Touch ID ou mot de passe), ou vérifier l'accès dans Réglages Système › Confidentialité et sécurité › Réseau local.")}</p>
          <div className="toolbar">
            <button className="button small primary" disabled={busy !== null} onClick={() => load(true, true)}>{busy === "admin" ? <span className="spinner" /> : null}{tr("Analyser avec les droits administrateur")}</button>
            <button className="button small" onClick={() => openUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork").catch(() => {})}>{tr("Ouvrir les réglages Réseau local")}</button>
          </div>
          <div className="mono small muted selectable">udp → {tr("routeur")} : {lan.diagnostic.udpError ?? "ok"} · arp : {tr("code")} {lan.diagnostic.arpCode ?? "?"}{lan.diagnostic.arpSample ? ` « ${lan.diagnostic.arpSample} »` : ""} · netstat : {lan.diagnostic.netstatLines} {tr("lignes")} · {lan.diagnostic.admin ? "admin" : tr("sans droits")}</div>
          <div className="mono small muted">arp : {lan.diagnostic.arpLines} {tr("lignes")}{lan.diagnostic.arpError ? ` · ${lan.diagnostic.arpError}` : ""} · {tr("interface")} {lan.diagnostic.interface ?? "?"} · {tr("routeur joignable")} : {lan.diagnostic.gatewayReachable == null ? "?" : lan.diagnostic.gatewayReachable ? tr("oui") : tr("non")}</div>
        </div>
      )}
      {filtered.length > 0 && (
        <div className="table-wrap scroll">
          <table className="table">
            <thead><tr><th>{tr("Appareil")}</th><th>{tr("Adresse IP")}</th><th>{tr("Adresse MAC")}</th><th>{tr("Fabricant")}</th><th>{tr("Interface")}</th></tr></thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={`${d.interface}-${d.ip}`}>
                  <td>
                    <div className="device-cell">
                      <span className="name">
                        {d.isGateway && <span className="pill ok"><Router size={10} /> {tr("Routeur")}</span>}{" "}
                        {d.bonjourName ?? d.name ?? <span className="muted">—</span>}
                      </span>
                      {d.bonjourName && d.name && <span className="muted small mono">{d.name}</span>}
                      {d.services.length > 0 && <span className="chips">{d.services.map((x) => <span key={x} className="chip">{tr(x)}</span>)}</span>}
                    </div>
                  </td>
                  <td className="mono small selectable">{d.ip}</td>
                  <td className="mono small selectable">{d.mac}</td>
                  <td>{vendorText(d)}</td>
                  <td className="mono small muted">{d.interface}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {lan && <span className="muted small">{tr("{{0}} appareils", filtered.length)}{lan.ouiDate ? ` · ${tr("base des fabricants du {{0}}", fmt.dateTime(new Date(lan.ouiDate * 1000)))}` : ""}{lan.ouiDate && <> · <button className="link-button small" onClick={vendors} disabled={busy !== null}>{tr("Mettre à jour")}</button></>}</span>}
    </div>
  );
}
