import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Gauge } from "lucide-react";
import { useTr } from "../../i18n";
import * as fmt from "../../lib/format";
import { useSettings, type SpeedResult } from "../../lib/settings";
import { ErrorBanner } from "../../ui/Card";
import { Ring } from "../../ui/Ring";

const mbps = (bits: number | null) => (bits == null ? null : bits / 1_000_000);
/** Échelle logarithmique : 1 Mbit/s en bas, 1 Gbit/s plein, pour que 20 et 900 restent lisibles. */
const fraction = (value: number | null) => (value == null ? null : Math.min(1, Math.log10(value + 1) / 3));
const show = (value: number | null) => (value == null ? "—" : value >= 100 ? fmt.integer(value) : fmt.number(value, 1));

/** Test de débit avec l'outil de macOS (networkQuality), et historique des derniers tests. */
export function SpeedTab() {
  const { tr } = useTr();
  const tests = useSettings((s) => s.speedTests);
  const add = useSettings((s) => s.addSpeedTest);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = tests[0];

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      add(await invoke<SpeedResult>("network_speed_test"));
    } catch (e) {
      setError(String(e));
    }
    setRunning(false);
  };

  const down = mbps(latest?.download ?? null);
  const up = mbps(latest?.upload ?? null);

  return (
    <div className="settings-group">
      <div className="toolbar">
        <button className="button primary" onClick={run} disabled={running}>{running ? <span className="spinner" /> : <Gauge size={14} aria-hidden="true" />}{running ? tr("Test en cours… (environ 20 s)") : tr("Lancer un test")}</button>
        <span className="muted small">{tr("Test intégré à macOS (networkQuality), avec les serveurs d'Apple.")}</span>
      </div>
      {error && <ErrorBanner message={error} />}
      {!latest && !running && <div className="empty-state"><Gauge size={28} /><strong>{tr("Aucun test pour l'instant")}</strong><p>{tr("Mesure les débits descendant et montant, et la réactivité de la connexion quand elle est chargée.")}</p></div>}
      {latest && (
        <div className={`speed-gauges ${running ? "dimmed" : ""}`}>
          <div className="speed-gauge">
            <Ring fraction={fraction(down)} size={150} thickness={12} color="var(--metric-cpu)" value={show(down)} caption="Mbit/s" label={tr("Descendant")} />
            <strong>↓ {tr("Descendant")}</strong>
          </div>
          <div className="speed-gauge">
            <Ring fraction={fraction(up)} size={150} thickness={12} color="var(--metric-memory)" value={show(up)} caption="Mbit/s" label={tr("Montant")} />
            <strong>↑ {tr("Montant")}</strong>
          </div>
          <div className="speed-facts">
            <div><span>{tr("Réactivité")}</span><strong>{latest.responsiveness != null ? `${fmt.integer(latest.responsiveness)} RPM` : "—"}</strong>
              <em className="muted small">{tr("Allers-retours par minute quand la connexion est chargée : plus c'est haut, mieux c'est.")}</em></div>
            <div><span>{tr("Latence à vide")}</span><strong>{latest.baseRtt != null ? `${fmt.number(latest.baseRtt, 0)} ms` : "—"}</strong></div>
            <div><span>{tr("Interface")}</span><strong className="mono">{latest.interface ?? "—"}</strong></div>
            <div><span>{tr("Mesuré")}</span><strong>{fmt.dateTime(new Date(latest.time * 1000))}</strong></div>
          </div>
        </div>
      )}
      {tests.length > 1 && (
        <>
          <h2 className="settings-title">{tr("Tests précédents")}</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Date")}</th><th className="num">↓ Mbit/s</th><th className="num">↑ Mbit/s</th><th className="num">RPM</th><th className="num">{tr("Latence")}</th><th>{tr("Interface")}</th></tr></thead>
              <tbody>
                {tests.map((t) => (
                  <tr key={t.time}>
                    <td>{fmt.dateTime(new Date(t.time * 1000))}</td>
                    <td className="num">{show(mbps(t.download))}</td>
                    <td className="num">{show(mbps(t.upload))}</td>
                    <td className="num">{t.responsiveness != null ? fmt.integer(t.responsiveness) : "—"}</td>
                    <td className="num">{t.baseRtt != null ? `${fmt.number(t.baseRtt, 0)} ms` : "—"}</td>
                    <td className="mono small">{t.interface ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
