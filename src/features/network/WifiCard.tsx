import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { MapPin, Wifi as WifiIcon } from "lucide-react";
import { useTr } from "../../i18n";
import { Card, ValueRow } from "../../ui/Card";

type Wifi = {
  interface: string | null; ssid: string | null; phyMode: string | null; channel: string | null; band: string | null; width: string | null;
  security: string | null; signal: number | null; noise: number | null; txRate: number | null; mcs: number | null; country: string | null;
};

type LocationStatus = "notDetermined" | "restricted" | "denied" | "authorized" | "unavailable";

/** Qualité du signal d'après sa puissance (dBm) : 4 barres comme dans la barre des menus. */
function quality(signal: number | null): { bars: number; key: string; color: string } {
  if (signal == null) return { bars: 0, key: "Inconnu", color: "var(--text-muted)" };
  if (signal >= -55) return { bars: 4, key: "Excellent", color: "var(--level-ok)" };
  if (signal >= -67) return { bars: 3, key: "Bon", color: "var(--level-ok)" };
  if (signal >= -75) return { bars: 2, key: "Moyen", color: "var(--level-warn)" };
  return { bars: 1, key: "Faible", color: "var(--level-high)" };
}

/** Réseau Wi-Fi connecté (system_profiler, quelques secondes). */
export function WifiCard() {
  const { tr } = useTr();
  const [wifi, setWifi] = useState<Wifi | null | undefined>(undefined);
  const [location, setLocation] = useState<LocationStatus | null>(null);
  const [asking, setAsking] = useState(false);
  const load = () => invoke<Wifi | null>("network_wifi").then(setWifi).catch(() => setWifi(null));
  useEffect(() => {
    load();
    invoke<LocationStatus>("location_status").then(setLocation).catch(() => {});
  }, []);

  /** Affiche la demande de macOS, puis attend la réponse (30 s au plus) pour relire le Wi-Fi. */
  const ask = async () => {
    if (location === "denied" || location === "restricted") {
      openUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices").catch(() => {});
      return;
    }
    setAsking(true);
    await invoke("location_request").catch(() => {});
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const status = await invoke<LocationStatus>("location_status").catch(() => null);
      if (status && status !== "notDetermined") {
        setLocation(status);
        if (status === "authorized") await load();
        break;
      }
    }
    setAsking(false);
  };

  if (wifi === null) return null;
  const q = quality(wifi?.signal ?? null);
  const snr = wifi?.signal != null && wifi.noise != null ? wifi.signal - wifi.noise : null;
  return (
    <Card title={tr("Connexion Wi-Fi")}>
      {wifi === undefined ? <p className="muted"><span className="spinner dark" /> {tr("Lecture du Wi-Fi…")}</p> : (
        <>
          <div className="wifi-head">
            <span className="wifi-bars" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => <span key={n} style={{ height: 4 + n * 4, background: n <= q.bars ? q.color : "var(--track)" }} />)}
            </span>
            <div className="item-cell-text">
              <strong className="big-ssid">{wifi.ssid ?? tr("Nom masqué par macOS")}</strong>
              <span className="muted small">{tr(q.key)}{wifi.signal != null ? ` · ${wifi.signal} dBm` : ""}{snr != null ? ` · ${tr("rapport signal/bruit {{0}} dB", snr)}` : ""}</span>
            </div>
            <WifiIcon size={18} className="muted" />
          </div>
          {wifi.band && <ValueRow label={tr("Bande")} value={[wifi.band, wifi.width].filter(Boolean).join(" · ")} />}
          {wifi.channel && <ValueRow label={tr("Canal")} value={wifi.channel} />}
          {wifi.phyMode && <ValueRow label={tr("Norme")} value={wifi.phyMode} />}
          {wifi.txRate != null && <ValueRow label={tr("Débit de la liaison")} value={`${wifi.txRate} Mbit/s`} />}
          {wifi.security && <ValueRow label={tr("Sécurité")} value={tr(wifi.security)} />}
          {!wifi.ssid && location !== "authorized" && (
            <div className="location-ask">
              <span className="muted small">{location === "denied" || location === "restricted"
                ? tr("La localisation a été refusée à Octopus : active-la dans Réglages Système pour voir le nom du réseau.")
                : tr("macOS ne donne le nom du réseau qu'aux apps autorisées à utiliser la localisation. Octopus ne lit jamais la position de ton Mac.")}</span>
              <button className="button small" onClick={ask} disabled={asking}>
                {asking ? <span className="spinner dark" /> : <MapPin size={13} aria-hidden="true" />}
                {location === "denied" || location === "restricted" ? tr("Ouvrir les réglages de localisation") : asking ? tr("Réponds à la demande de macOS…") : tr("Autoriser la localisation")}
              </button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
