import { openUrl } from "@tauri-apps/plugin-opener";
import { FULL_DISK_ACCESS_URL, usePermissions } from "../../lib/permissions";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight } from "lucide-react";
import { useTr } from "../../i18n";
import { moleUpdate, useApp } from "../../app/store";
import { ipc } from "../../lib/ipc";
import { parseMoleDate, sessionCommand, type MoleHistory, type MoleSession, type MoleStatus } from "../../lib/mole";
import * as fmt from "../../lib/format";
import { useMoleStatus } from "../../lib/useMoleStatus";
import { useSession } from "../../terminal/session";
import { Ring } from "../../ui/Ring";
import { levelColor, summarize } from "../security/api";
import { relativeWithDate } from "../../lib/text";
import { healthMessage, memoryPressure } from "../../lib/moleText";
import { SectionCards } from "../section/SectionCards";

type Todo = { id: string; title: string; detail: string; action: string; color: string; run: () => void };

/**
 * Accueil (maquette « Fusion ») : santé, choses à faire, disque, mesures, dernières commandes.
 * Les blocs qui dépendent d'outils pas encore portés (sécurité, répartition du disque,
 * Homebrew) s'ajouteront avec eux.
 */
export function HomeView() {
  const { tr, language } = useTr();
  const { mole, latestMole, selection, select, refreshMole, security } = useApp();
  const sec = security ? summarize(security.checks) : null;
  const { running, start } = useSession();
  const installed = mole?.state === "installed";
  const { latest: status } = useMoleStatus(installed);
  const [sessions, setSessions] = useState<MoleSession[] | null>(null);

  useEffect(() => {
    if (!installed) return;
    invoke<MoleHistory>("mole_history", { limit: 4 }).then((h) => setSessions(h.sessions ?? [])).catch(() => setSessions([]));
  }, [installed]);

  // Choses à faire, d'après ce qu'Octopus sait déjà
  const todos: Todo[] = [];
  const fullDiskAccess = usePermissions((s) => s.fullDiskAccess);
  if (fullDiskAccess === "missing") {
    todos.push({ id: "fda", title: tr("Accès complet au disque manquant"), detail: tr("Mole ne peut pas nettoyer les dossiers protégés (Mail, Messages, Safari…)"),
      action: tr("Autoriser…"), color: "orange", run: () => { openUrl(FULL_DISK_ACCESS_URL).catch(() => {}); } });
  }
  if (mole?.state === "missing") {
    todos.push({ id: "install", title: tr("Mole n'est pas installé"), detail: tr("Nécessaire pour le nettoyage et l'état du Mac"), action: tr("Installer"), color: "orange",
      run: () => start(tr("Installation de Mole"), selection, ipc.moleInstall(), refreshMole) });
  }
  const newer = moleUpdate(mole, latestMole);
  if (newer && mole?.state === "installed") {
    todos.push({ id: "update", title: tr("Mole {{0}} est disponible", newer), detail: tr("Version installée : {{0}}", mole.version ?? "?"), action: tr("Mettre à jour"), color: "gray",
      run: () => start(tr("Mise à jour de Mole"), selection, ipc.moleUpdate(), refreshMole) });
  }
  const root = status?.disks?.find((d) => d.mount === "/");
  if (root && (root.used_percent ?? 0) >= 85) {
    todos.push({ id: "disk", title: tr("Disque presque plein"), detail: tr("{{0}} utilisés", fmt.percent(root.used_percent)), action: tr("Nettoyer"), color: "green", run: () => select("clean") });
  }

  if (sec && sec.problems > 0) {
    todos.push({ id: "security", title: sec.problems === 1 ? tr("1 point de sécurité à vérifier") : tr("{{0}} points de sécurité à vérifier", sec.problems),
      detail: tr("D'après les vérifications de sécurité"), action: tr("Voir"), color: "red", run: () => select("security") });
  }

  const now = new Date();
  const dateLine = [
    now.toLocaleDateString(language === "en" ? "en-US" : "fr-FR", { weekday: "long", day: "numeric", month: "long" }),
    status?.hardware?.model,
  ].filter(Boolean).join(" · ");
  const headline = todos.length === 0 ? tr("Tout est en ordre.") : todos.length === 1 ? tr("Une chose à faire.") : tr("{{0}} choses à faire.", todos.length);

  return (
    <div className="page home">
      <header className="home-header">
        <Ring fraction={status?.health_score != null ? status.health_score / 100 : null} size={112} thickness={10}
          color={fmt.healthColor(status?.health_score)} value={status ? fmt.integer(status.health_score) : "—"}
          caption={tr("santé")} label={tr("Score de santé")} />
        <div className="home-title">
          <p className="home-date">{dateLine}</p>
          <h1>{tr("Bonjour.")} {headline}</h1>
          {status?.health_score_msg && <p>{healthMessage(status.health_score_msg, tr)}</p>}
        </div>
      </header>

      <div className="home-columns">
        {todos.length > 0 && (
          <section className="todo-list" aria-label={tr("À faire")}>
            {todos.map((todo) => (
              <article key={todo.id} className="todo" style={{ "--ink": `var(--cat-${todo.color}-ink)`, "--soft": `var(--cat-${todo.color}-soft)` } as React.CSSProperties}>
                <span className="todo-chip"><ChevronRight size={16} strokeWidth={3} aria-hidden="true" /></span>
                <div className="todo-text"><strong>{todo.title}</strong><span>{todo.detail}</span></div>
                <button className="button primary" onClick={todo.run} disabled={running}>{todo.action}</button>
              </article>
            ))}
          </section>
        )}
        <DiskCard status={status} trashLabel={tr("Corbeille")} />
      </div>

      <section className="ring-cards" aria-label={tr("Mesures")}>
        <RingCard label={tr("CPU")} fraction={status?.cpu?.usage != null ? status.cpu.usage / 100 : null} value={fmt.percent(status?.cpu?.usage)}
          color="var(--metric-cpu)" summary={status?.cpu?.core_count != null ? tr("{{0}} cœurs", status.cpu.core_count) : "—"}
          detail={status?.thermal?.cpu_temp ? `${fmt.number(status.thermal.cpu_temp, 0)} °C` : tr("Charge {{0}}", fmt.number(status?.cpu?.load1, 2))} />
        <RingCard label={tr("Mémoire")} fraction={status?.memory?.used_percent != null ? status.memory.used_percent / 100 : null} value={fmt.percent(status?.memory?.used_percent)}
          color="var(--metric-memory)" summary={tr("{{0}} sur {{1}}", fmt.bytes(status?.memory?.used), fmt.bytes(status?.memory?.total))}
          detail={status?.memory?.pressure ? tr("pression {{0}}", memoryPressure(status.memory.pressure, tr) ?? "") : tr("{{0}} disponibles", fmt.bytes(status?.memory?.available))} />
        <RingCard label={tr("Sécurité")} fraction={sec && sec.total > 0 ? sec.ok / sec.total : null} value={sec ? `${sec.ok}/${sec.total}` : "—"}
          color={sec ? levelColor(sec.overall) : "var(--track)"} summary={!sec ? "—" : sec.problems === 0 ? tr("Tout est au vert") : sec.problems === 1 ? tr("1 point à vérifier") : tr("{{0}} points à vérifier", sec.problems)}
          detail={security ? tr("vérifié {{0}}", relativeWithDate(security.at / 1000).split(" (")[0]) : tr("Vérification en cours…")} />
        <RingCard label={tr("Disque")} fraction={root?.used_percent != null ? root.used_percent / 100 : null} value={fmt.percent(root?.used_percent)}
          color="var(--metric-disk)" summary={tr("{{0}} libres", fmt.bytes(root?.total != null && root?.used != null ? root.total - root.used : null))}
          detail={tr("sur {{0}}", fmt.bytes(root?.total))} />
        {status?.batteries?.[0] && (() => {
          const b = status.batteries![0];
          return (
            <RingCard label={tr("Batterie")} fraction={b.percent != null ? b.percent / 100 : null} value={b.percent != null ? `${b.percent} %` : "—"}
              color="var(--metric-battery)" summary={b.status === "AC" ? tr("Sur secteur") : b.status ?? "—"}
              detail={b.cycle_count != null ? tr("{{0}} cycles", b.cycle_count) : "—"} />
          );
        })()}
      </section>

      <section className="recent" aria-label={tr("Dernières commandes")}>
        <div className="recent-head">
          <h2>{tr("Dernières commandes")}</h2>
          <button className="link-button" onClick={() => select("history")}>{tr("Historique complet")}</button>
        </div>
        {sessions === null && installed && <p className="muted">{tr("Lecture de l'historique…")}</p>}
        {sessions?.length === 0 && <p className="muted">{tr("Aucune opération")}</p>}
        {/* Deux colonnes : quatre commandes sur deux lignes, l'accueil tient sans ascenseur */}
        {sessions && sessions.length > 0 && <div className="recent-grid">{sessions.map((s, i) => <RecentRow key={i} session={s} />)}</div>}
      </section>

      <SectionCards />
    </div>
  );
}

function RingCard({ label, fraction, value, color, summary, detail }: { label: string; fraction: number | null; value: string; color: string; summary: string; detail: string }) {
  return (
    <article className="ring-card">
      <Ring fraction={fraction} size={72} thickness={7} color={color} value={value} label={label} />
      <div className="ring-card-text">
        <span className="ring-card-label">{label}</span>
        <strong>{summary}</strong>
        <span className="muted">{detail}</span>
      </div>
    </article>
  );
}

/** Disque système : utilisé, purgeable, libre. La répartition par type arrive avec l'explorateur. */
function DiskCard({ status, trashLabel }: { status: MoleStatus | null; trashLabel: string }) {
  const { tr } = useTr();
  const root = status?.disks?.find((d) => d.mount === "/");
  const total = root?.total ?? 0;
  const used = root?.used ?? 0;
  const purgeable = Math.min(root?.purgeable ?? 0, used);
  const pct = (v: number) => (total > 0 ? `${(v / total) * 100}%` : "0%");
  return (
    <section className="disk-card" aria-label={tr("Disque")}>
      <div className="disk-card-head"><strong>{tr("Disque")}</strong><span className="muted">{root ? tr("{{0}} libres sur {{1}}", fmt.bytes(total - used), fmt.bytes(total)) : "—"}</span></div>
      <div className="disk-bar" role="img" aria-label={tr("Occupation du disque système")}>
        <div style={{ width: pct(used - purgeable), background: "var(--metric-disk)" }} />
        <div style={{ width: pct(purgeable), background: "var(--cat-gray-ink)" }} />
      </div>
      <div className="disk-legend">
        <span><i style={{ background: "var(--metric-disk)" }} />{tr("Utilisé")}<strong>{fmt.bytes(root ? used - purgeable : null)}</strong></span>
        <span><i style={{ background: "var(--cat-gray-ink)" }} />{tr("Purgeable")}<strong>{fmt.bytes(root ? purgeable : null)}</strong></span>
        <span><i style={{ background: "var(--track)" }} />{tr("Libre")}<strong>{fmt.bytes(root ? total - used : null)}</strong></span>
        <span><i style={{ background: "transparent", border: "1px solid var(--border)" }} />{trashLabel}<strong>{fmt.bytes(status?.trash_size)}</strong></span>
      </div>
    </section>
  );
}

function RecentRow({ session }: { session: MoleSession }) {
  const { tr } = useTr();
  const a = session.actions;
  const failures = (a?.failed ?? 0) + (session.failed_tasks ?? 0);
  const did = (a?.removed ?? 0) + (a?.trashed ?? 0) + (a?.rebuilt ?? 0) + (a?.other ?? 0);
  const dot = failures > 0 ? "var(--level-warn)" : did > 0 || (session.items ?? 0) > 0 ? "var(--level-ok)" : "var(--cat-gray-ink)";
  const result = failures > 0 ? tr("{{0}} échecs", failures)
    : session.size && session.size !== "0B" ? session.size
    : session.items ? tr("{{0}} éléments", session.items) : tr("Rien à faire");
  return (
    <div className="recent-row">
      <span className="dot" style={{ background: dot }} />
      <span className="mono grow">{sessionCommand(session)}</span>
      <span className="muted">{result}</span>
      <span className="muted when">{fmt.relativeDay(parseMoleDate(session.started_at))}</span>
    </div>
  );
}
