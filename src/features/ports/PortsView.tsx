import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { useTr } from "../../i18n";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { ErrorBanner } from "../../ui/Card";
import { fileIcon, useIcons } from "../../lib/icons";

type Port = { port: number; pid: number; processName: string; user: string | null; addresses: string[]; executablePath: string | null; commandLine: string | null };

/** App qui contient l'exécutable (« /Applications/Foo.app »), sinon l'exécutable lui-même. */
function iconSource(p: Port): string | null {
  const exe = p.executablePath;
  if (!exe) return null;
  const i = exe.indexOf(".app/");
  return fileIcon(i >= 0 ? exe.slice(0, i + 4) : exe);
}

/** Port connu, pour donner une idée de ce que c'est. */
function service(port: number): string | null {
  const known: Record<number, string> = { 22: "SSH", 80: "HTTP", 8080: "HTTP", 8000: "HTTP", 8888: "HTTP", 443: "HTTPS", 8443: "HTTPS",
    3306: "MySQL", 5432: "PostgreSQL", 6379: "Redis", 27017: "MongoDB", 5000: "AirPlay", 7000: "AirPlay", 11434: "Ollama" };
  if ([3000, 3001, 4200, 5173, 5174, 8081].includes(port)) return "Serveur de dev";
  if (port === 5900) return "Partage d'écran";
  if (port === 445) return "Partage de fichiers";
  if (port === 631) return "Impression";
  return known[port] ?? null;
}

/** Ports TCP en écoute (portage de PortsView.swift). */
export function PortsView() {
  const { tr } = useTr();
  const [ports, setPorts] = useState<Port[] | null>(null);
  const icons = useIcons((ports ?? []).flatMap((p) => { const src = iconSource(p); return src ? [src] : []; }), 20);
  const [system, setSystem] = useState(false);
  const [loading, setLoading] = useState(false);
  const [me, setMe] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState<{ port: Port; force: boolean } | null>(null);

  const scan = async (includeSystem = system) => {
    setLoading(true);
    setError(null);
    try {
      setPorts(await invoke<Port[]>("ports_scan", { includeSystem }));
    } catch (e) {
      setError(String(e));
      if (includeSystem) setSystem(false);
    }
    setLoading(false);
  };
  useEffect(() => { invoke<string>("current_user").then(setMe); scan(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const home = me ? `/Users/${me}` : "";
  const addresses = (p: Port) => {
    if (p.addresses.some((a) => ["*", "[::]", "0.0.0.0"].includes(a))) return tr("Toutes les interfaces");
    if (p.addresses.every((a) => ["127.0.0.1", "[::1]", "localhost"].includes(a))) return tr("Local uniquement");
    return p.addresses.join(", ");
  };

  const stop = async () => {
    if (!stopping) return;
    const { port, force } = stopping;
    setStopping(null);
    try {
      await invoke("ports_stop", { pid: port.pid, force, otherUser: !!port.user && port.user !== me });
      setMessage(force ? tr("{{0}} (PID {{1}}) a été arrêté de force.", port.processName, port.pid) : tr("Demande d'arrêt envoyée à {{0}} (PID {{1}}).", port.processName, port.pid));
    } catch (e) {
      setError(tr("Impossible d'arrêter {{0}} : {{1}}", port.processName, String(e)));
    }
    setTimeout(() => scan(), 600);
  };

  return (
    <div className="page">
      <div className="toolbar">
        <label className="toggle">
          <input type="checkbox" checked={system} onChange={(e) => { setSystem(e.target.checked); scan(e.target.checked); }} />
          <span>{tr("Inclure les processus du système (droits administrateur)")}</span>
        </label>
        <span className="grow" />
        {loading && <span className="spinner dark" aria-label={tr("Chargement")} />}
        <button className="button" onClick={() => scan()} disabled={loading}><RefreshCw size={14} aria-hidden="true" />{tr("Actualiser")}</button>
      </div>
      {error && <ErrorBanner message={error} />}
      {message && <div className="notice">{message}</div>}
      {ports?.length === 0 && <p className="empty-state">{tr("Aucun port en écoute")}</p>}
      {ports && ports.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th className="num">{tr("Port")}</th><th>{tr("Processus")}</th><th>{tr("Écoute sur")}</th><th>{tr("Utilisateur")}</th><th>{tr("Commande")}</th><th /></tr></thead>
            <tbody>
              {ports.map((p) => (
                <tr key={`${p.pid}-${p.port}`}>
                  <td className="num"><strong>{p.port}</strong>{service(p.port) && <div className="muted small">{tr(service(p.port)!)}</div>}</td>
                  <td>
                    <div className="item-cell">
                      {(() => { const src = iconSource(p); const img = src ? icons.get(src) : null; return img ? <img src={img} width={20} height={20} alt="" /> : <span className="item-cell-icon" />; })()}
                      <div className="item-cell-text"><span className="name">{p.processName}</span><span className="muted small">PID {p.pid}</span></div>
                    </div>
                  </td>
                  <td>{addresses(p)}</td>
                  <td>{p.user ?? "—"}</td>
                  <td className="command-cell mono small" title={p.commandLine ?? ""}>{(p.commandLine ?? p.executablePath ?? p.processName).replace(home, "~")}</td>
                  <td className="num nowrap">
                    <button className="button small" onClick={() => setStopping({ port: p, force: false })}>{tr("Arrêter")}</button>
                    <button className="button small danger-outline" onClick={() => setStopping({ port: p, force: true })}>{tr("Forcer")}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={stopping !== null}
        title={stopping?.force ? tr("Forcer l'arrêt de {{0}} ?", stopping.port.processName) : tr("Arrêter {{0}} ?", stopping?.port.processName ?? "")}
        message={stopping?.force ? tr("Le processus est tué immédiatement : ses données non enregistrées sont perdues.") : tr("Le processus reçoit une demande de fermeture (comme Quitter).")}
        confirmLabel={stopping?.force ? tr("Forcer") : tr("Arrêter")}
        onConfirm={stop}
        onCancel={() => setStopping(null)}
      />
    </div>
  );
}
