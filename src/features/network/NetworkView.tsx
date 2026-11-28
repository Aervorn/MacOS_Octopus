import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { launchCommand } from "../../lib/launch";
import { useSession } from "../../terminal/session";
import { Card, ErrorBanner, ValueRow } from "../../ui/Card";
import { HostsEditor } from "./HostsEditor";
import { WifiCard } from "./WifiCard";
import { LiveTraffic } from "./LiveTraffic";
import { SpeedTab } from "./SpeedTab";
import { DevicesTab } from "./DevicesTab";

type Interface = { device: string; portName: string | null; ipv4: string[]; ipv6: string[]; isVpn: boolean };
type Overview = { interfaces: Interface[]; gateway: string | null; defaultInterface: string | null; dnsServers: string[] };

/** Réseau (portage de NetworkView.swift) : vue d'ensemble, diagnostic et fichier hosts. */
export function NetworkView() {
  const { tr } = useTr();
  const [tab, setTab] = useState<"overview" | "speed" | "devices" | "hosts">("overview");
  const tabs = [["overview", "Vue d'ensemble"], ["speed", "Test de débit"], ["devices", "Appareils"], ["hosts", "Fichier hosts"]] as const;
  return (
    // Onglet Appareils : la page prend la hauteur de la fenêtre, la liste défile seule
    <div className={`page ${tab === "devices" ? "fill" : ""}`}>
      <div className="segmented" role="tablist" aria-label={tr("Réseau")}>
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>{tr(label)}</button>
        ))}
      </div>
      {tab === "overview" && <OverviewTab />}
      {tab === "speed" && <SpeedTab />}
      {tab === "devices" && <DevicesTab />}
      {tab === "hosts" && <HostsEditor />}
    </div>
  );
}

function OverviewTab() {
  const { tr } = useTr();
  const selection = useApp((s) => s.selection);
  const { running, start } = useSession();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [publicIp, setPublicIp] = useState<{ v4: string | null; v6: string | null } | null>(null);
  const [fetchingIp, setFetchingIp] = useState(false);
  const [host, setHost] = useState("apple.com");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => invoke<Overview>("network_overview").then(setOverview).catch((e) => setError(String(e)));
  useEffect(() => { reload(); }, []);

  const fetchIp = async () => {
    setFetchingIp(true);
    const ip = await invoke<{ v4: string | null; v6: string | null }>("network_public_ip");
    setPublicIp(ip);
    if (!ip.v4 && !ip.v6) setMessage(tr("IP publique introuvable (pas de connexion Internet ?)"));
    setFetchingIp(false);
  };
  const flush = async () => {
    try {
      await invoke("network_flush_dns");
      setMessage(tr("Cache DNS vidé."));
    } catch (e) {
      setError(String(e));
    }
  };
  const diagnose = (kind: string, label: string) =>
    start(`${label} ${host.trim()}`, selection, launchCommand("network_diagnostic", { kind, host }));

  return (
    <>
      <div className="toolbar">
        <span className="grow" />
        <button className="button" onClick={flush}>{tr("Vider le cache DNS")}</button>
        <button className="button" onClick={reload}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} />}
      {message && <div className="notice">{message}</div>}
      {!overview && !error && <p className="loading">{tr("Lecture du réseau…")}</p>}
      {overview && (
        <div className="card-grid">
          <WifiCard />
          <LiveTraffic />
          {overview.interfaces.map((i) => (
            <Card key={i.device} title={i.portName ?? (i.isVpn ? tr("VPN / tunnel") : i.device)}>
              <div className="value-row"><span className="mono">{i.device}</span>{i.device === overview.defaultInterface && <span className="pill">{tr("Par défaut")}</span>}</div>
              {i.ipv4.map((ip) => <ValueRow key={ip} label="IPv4" value={<span className="mono selectable">{ip}</span>} />)}
              {i.ipv6.map((ip) => <ValueRow key={ip} label="IPv6" value={<span className="mono selectable small">{ip}</span>} />)}
            </Card>
          ))}
          <Card title={tr("Routeur et DNS")}>
            <ValueRow label={tr("Routeur")} value={<span className="mono selectable">{overview.gateway ?? "—"}</span>} />
            {overview.dnsServers.map((d, n) => <ValueRow key={d} label={n === 0 ? "DNS" : ""} value={<span className="mono selectable">{d}</span>} />)}
          </Card>
          <Card title={tr("IP publique")}>
            {publicIp ? (
              <>
                <ValueRow label="IPv4" value={<span className="mono selectable">{publicIp.v4 ?? "—"}</span>} />
                <ValueRow label="IPv6" value={<span className="mono selectable small">{publicIp.v6 ?? "—"}</span>} />
              </>
            ) : <span className="muted small">{tr("Demandée à ipify.org, seulement si tu cliques.")}</span>}
            <button className="button small" onClick={fetchIp} disabled={fetchingIp}>{publicIp ? tr("Actualiser") : tr("Afficher")}</button>
          </Card>
        </div>
      )}

      <section className="settings-group">
        <h2 className="settings-title">{tr("Diagnostic")}</h2>
        <form className="field" onSubmit={(e) => { e.preventDefault(); diagnose("ping", "ping"); }}>
          <input className="input mono grow" value={host} onChange={(e) => setHost(e.target.value)} spellCheck={false} aria-label={tr("Hôte")} />
          <button type="submit" className="button" disabled={running || !host.trim()}>Ping</button>
          <button type="button" className="button" disabled={running || !host.trim()} onClick={() => diagnose("traceroute", "traceroute")}>Traceroute</button>
          <button type="button" className="button" disabled={running || !host.trim()} onClick={() => diagnose("lookup", "dscacheutil")}>{tr("Résolution DNS")}</button>
        </form>
      </section>
    </>
  );
}
