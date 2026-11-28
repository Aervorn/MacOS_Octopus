import { useTr } from "../../i18n";
import type { MoleStatus } from "../../lib/mole";
import * as fmt from "../../lib/format";
import { useMoleStatus } from "../../lib/useMoleStatus";
import { AreaChart, BarStrip } from "../../ui/AreaChart";
import { Card, CardActions, ErrorBanner, LevelBar, ValueRow } from "../../ui/Card";
import { useApp } from "../../app/store";
import { SymbolIcon } from "../../ui/Icon";
import type { Sample } from "../../lib/useMoleStatus";
import { Ring } from "../../ui/Ring";
import { batteryHealth, healthMessage } from "../../lib/moleText";

/** Bouton vers un autre outil de la barre latérale (titre et icône du manifeste). */
function GoTo({ id }: { id: string }) {
  const { tr } = useTr();
  const command = useApp((s) => s.manifest?.commands.find((c) => c.id === id));
  const select = useApp((s) => s.select);
  if (!command) return null;
  return (
    <button className="button small" onClick={() => select(id)}>
      <SymbolIcon symbol={command.symbol} size={14} />{tr(command.title)}
    </button>
  );
}

/** Tableau de bord en direct alimenté par `mo status --watch` (portage de StatusDashboardView.swift). */
export function StatusView() {
  const { tr } = useTr();
  const { latest: status, samples, error, retry } = useMoleStatus(true);

  return (
    <div className="page">
      {error && <ErrorBanner message={tr(error)} onRetry={retry} retryLabel={tr("Réessayer")} />}
      {!status && !error && <p className="loading">{tr("Lecture de l'état du Mac…")}</p>}
      {status && (
        <>
          <Header status={status} />
          <div className="card-grid">
            <CpuCard status={status} history={samples.map((s) => s.cpu)} />
            <MemoryCard status={status} history={samples.map((s) => s.memory)} />
            {status.batteries?.[0] && <BatteryCard status={status} />}
            <DisksCard status={status} />
            <NetworkCard status={status} samples={samples} />
            <ProcessesCard status={status} />
          </div>
        </>
      )}
    </div>
  );
}

function Header({ status }: { status: MoleStatus }) {
  const { tr } = useTr();
  const hw = status.hardware;
  return (
    <header className="status-header">
      <Ring fraction={status.health_score != null ? status.health_score / 100 : null} size={84} thickness={8}
        color={fmt.healthColor(status.health_score)} value={fmt.integer(status.health_score)} label={tr("Score de santé")} />
      <div className="status-header-text">
        <h2>{healthMessage(status.health_score_msg, tr) || tr("Santé")}</h2>
        <p>{[hw?.model, hw?.cpu_model, hw?.total_ram].filter(Boolean).join(" · ")}</p>
        <p className="muted">{[hw?.os_version, status.uptime && tr("allumé depuis {{0}}", status.uptime)].filter(Boolean).join(" · ")}</p>
      </div>
      {(status.trash_size ?? 0) > 0 && (
        <div className="status-trash"><span>{tr("Corbeille")}</span><strong>{fmt.bytes(status.trash_size)}</strong></div>
      )}
    </header>
  );
}

function CpuCard({ status, history }: { status: MoleStatus; history: number[] }) {
  const { tr } = useTr();
  const cpu = status.cpu;
  const cores = cpu?.core_count != null
    ? cpu.p_core_count != null && cpu.e_core_count != null
      ? tr("{{0}} cœurs ({{1}} performance, {{2}} efficacité)", cpu.core_count, cpu.p_core_count, cpu.e_core_count)
      : tr("{{0}} cœurs", cpu.core_count)
    : null;
  return (
    <Card title={tr("Processeur")}>
      <div className="big-row">
        <div><strong className="big-value">{fmt.percent(cpu?.usage)}</strong>{cores && <span className="muted">{cores}</span>}</div>
        <div className="aside"><span className="muted">{tr("Charge")}</span><span className="mono">{[cpu?.load1, cpu?.load5, cpu?.load15].map((v) => fmt.number(v, 2)).join(" · ")}</span></div>
      </div>
      <AreaChart values={history} color="var(--metric-cpu)" label={tr("Processeur")} />
      {cpu?.per_core && cpu.per_core.length > 0 && <BarStrip values={cpu.per_core} colorFor={fmt.levelColor} label={tr("Charge par cœur")} />}
    </Card>
  );
}

function MemoryCard({ status, history }: { status: MoleStatus; history: number[] }) {
  const { tr } = useTr();
  const m = status.memory;
  return (
    <Card title={tr("Mémoire")}>
      <div className="big-row"><div><strong className="big-value">{fmt.percent(m?.used_percent)}</strong><span className="muted">{tr("{{0}} sur {{1}}", fmt.bytes(m?.used), fmt.bytes(m?.total))}</span></div></div>
      <AreaChart values={history} color="var(--metric-memory)" label={tr("Mémoire")} />
      <ValueRow label={tr("Disponible")} value={fmt.bytes(m?.available)} />
      <ValueRow label={tr("En cache")} value={fmt.bytes(m?.cached)} />
      {(m?.swap_used ?? 0) > 0 && <ValueRow label={tr("Swap")} value={tr("{{0}} sur {{1}}", fmt.bytes(m?.swap_used), fmt.bytes(m?.swap_total))} />}
      <CardActions><GoTo id="optimize" /></CardActions>
    </Card>
  );
}

function DisksCard({ status }: { status: MoleStatus }) {
  const { tr } = useTr();
  return (
    <Card title={tr("Disques")}>
      {(status.disks ?? []).map((disk) => (
        <div key={disk.mount} className="disk-row">
          <div className="value-row">
            <span>{disk.mount === "/" ? tr("Disque système") : disk.mount}{disk.external && <span className="muted"> · {tr("externe")}</span>}</span>
            <span className="value">{fmt.bytes(disk.used)} / {fmt.bytes(disk.total)}</span>
          </div>
          <LevelBar fraction={(disk.used_percent ?? 0) / 100} color={fmt.levelColor((disk.used_percent ?? 0) / 100)} />
          {(disk.purgeable ?? 0) > 0 && <span className="muted small">{tr("{{0}} purgeables par macOS", fmt.bytes(disk.purgeable))}</span>}
          {disk.smart_status && disk.smart_status.toLowerCase() !== "verified" && (
            <span className="warn small">{tr("État SMART : {{0}}", disk.smart_status)}</span>
          )}
        </div>
      ))}
      <CardActions>
        <GoTo id="analyze" />
        <GoTo id="clean" />
        {(status.disks ?? []).some((d) => (d.purgeable ?? 0) > 0) && <GoTo id="snapshots" />}
      </CardActions>
    </Card>
  );
}

function BatteryCard({ status }: { status: MoleStatus }) {
  const { tr } = useTr();
  const b = status.batteries![0];
  const t = status.thermal;
  return (
    <Card title={tr("Batterie")}>
      <div className="big-row"><div><strong className="big-value">{b.percent != null ? `${b.percent} %` : "—"}</strong><span className="muted">{b.status === "AC" ? tr("Sur secteur") : b.status}</span></div></div>
      <ValueRow label={tr("Santé")} value={batteryHealth(b.health, tr) ?? "—"} />
      <ValueRow label={tr("Capacité maximale")} value={b.capacity != null ? `${b.capacity} %` : "—"} />
      <ValueRow label={tr("Cycles")} value={fmt.integer(b.cycle_count)} />
      {(t?.battery_temp ?? 0) > 0 && <ValueRow label={tr("Température")} value={`${fmt.number(t!.battery_temp)} °C`} />}
      {(t?.system_power ?? 0) > 0 && <ValueRow label={tr("Consommation")} value={`${fmt.number(t!.system_power)} W`} />}
    </Card>
  );
}

function NetworkCard({ status, samples }: { status: MoleStatus; samples: Sample[] }) {
  const { tr } = useTr();
  const active = (status.network ?? []).filter((n) => (n.ip ?? "") !== "");
  const rx = samples.map((s) => s.rx);
  const tx = samples.map((s) => s.tx);
  // Échelle : le plus haut débit de l'historique, au moins 0,1 Mo/s pour ne pas grossir le bruit
  const peak = Math.max(0.1, ...rx, ...tx);
  const last = samples[samples.length - 1];
  return (
    <Card title={tr("Réseau")}>
      {last && (
        <div className="big-row">
          <div><strong className="big-value">↓ {fmt.number(last.rx, 2)}</strong><span className="muted">{tr("Mo/s")} · ↑ {fmt.number(last.tx, 2)} {tr("Mo/s")}</span></div>
          <div className="aside"><span className="muted">{tr("Pointe")}</span><span className="mono">{fmt.number(peak, 2)} {tr("Mo/s")}</span></div>
        </div>
      )}
      <AreaChart values={rx} second={tx} max={peak} color="var(--metric-network, var(--accent))" secondColor="var(--text-muted)"
        label={tr("Réseau")} valueText={last ? `↓ ${fmt.number(last.rx, 2)} ↑ ${fmt.number(last.tx, 2)} ${tr("Mo/s")}` : undefined} />
      {active.length === 0 && <p className="muted">{tr("Aucune interface connectée")}</p>}
      {active.map((n) => (
        <div key={n.name} className="net-row">
          <div className="value-row"><span className="mono">{n.name}</span><span className="value muted">{n.ip}</span></div>
          <span className="muted small mono">↓ {fmt.number(n.rx_rate_mbs, 2)} {tr("Mo/s")} · ↑ {fmt.number(n.tx_rate_mbs, 2)} {tr("Mo/s")}</span>
        </div>
      ))}
      {status.proxy?.enabled && <span className="muted small">{tr("Proxy / VPN actif ({{0}})", status.proxy.type ?? "?")}</span>}
      <CardActions><GoTo id="network" /><GoTo id="ports" /></CardActions>
    </Card>
  );
}

function ProcessesCard({ status }: { status: MoleStatus }) {
  const { tr } = useTr();
  return (
    <Card title={tr("Processus les plus gourmands")}>
      {(status.top_processes ?? []).map((p) => (
        <div key={p.pid} className="process-row">
          <span className="name">{p.name ?? p.command ?? "?"}</span>
          <span className="mono">{fmt.percent(p.cpu)}</span>
          <span className="mono muted">{fmt.bytes(p.memory_bytes)}</span>
        </div>
      ))}
      {status.procs != null && <span className="muted small">{tr("{{0}} processus au total", status.procs)}</span>}
    </Card>
  );
}
