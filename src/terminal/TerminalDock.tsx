import { useEffect, useRef } from "react";
import { CircleCheck, CircleX, Square, Terminal as TerminalIcon, X } from "lucide-react";
import { useTr } from "../i18n";
import { useSession } from "./session";
import { useApp } from "../app/store";
import { fitTerminal, getTerminal, parkTerminal } from "./xterm";

/**
 * Le terminal intégré avec sa barre de titre. Affiche la commande de l'outil `context`, ou un
 * message si aucune commande n'a été lancée ici (ou si une commande tourne dans un autre outil).
 */
export function TerminalDock({ context }: { context: string }) {
  const { tr } = useTr();
  const host = useRef<HTMLDivElement>(null);
  const { run, running, exit, stop, clear } = useSession();
  const visible = run !== null && run.context === context;

  // Le terminal unique est déplacé ici tant que la vue est affichée
  useEffect(() => {
    if (!visible || !host.current) return;
    const { element, terminal } = getTerminal();
    host.current.appendChild(element);
    fitTerminal();
    terminal.focus();
    const observer = new ResizeObserver(() => fitTerminal());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      parkTerminal();
    };
  }, [visible]);

  let status = null;
  if (visible && running) {
    status = <span className="term-status"><span className="spinner" aria-hidden="true" />{tr("En cours")}</span>;
  } else if (visible && exit) {
    const ok = exit.code === 0 && !exit.signal;
    status = (
      <span className={`term-status ${ok ? "ok" : "warn"}`}>
        {ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
        {ok ? tr("Terminé") : exit.signal ? tr("Interrompu ({{0}})", exit.signal) : tr("Code {{0}}", exit.code ?? "?")}
      </span>
    );
  }

  return (
    <section className="term" aria-label={tr("Terminal")}>
      <div className="term-bar">
        <TerminalIcon size={15} aria-hidden="true" />
        <span className="term-title">{visible ? run.title : tr("Terminal")}</span>
        {status}
        {visible && running && (
          <button className="icon-button" onClick={stop} title={tr("Arrêter la commande")} aria-label={tr("Arrêter la commande")}>
            <Square size={13} aria-hidden="true" />
          </button>
        )}
        <button className="icon-button" onClick={clear} disabled={!visible || running} title={tr("Effacer le terminal")} aria-label={tr("Effacer le terminal")}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      {visible ? (
        <div className="term-body" ref={host} />
      ) : (
        <div className="term-empty">
          <strong>{running ? tr("Une commande tourne dans un autre outil") : tr("Aucune commande lancée")}</strong>
          <span>{running
            ? tr("Elle se termine en arrière-plan ; reviens dans son outil pour la suivre.")
            : tr("Règle les options ci-dessus puis clique sur « Lancer » (⌘⏎) : la sortie de la commande s'affichera ici.")}</span>
          {/* Une commande peut attendre une réponse (Entrée, mot de passe) : on mène à elle */}
          {running && run && (
            <button className="button small" onClick={() => useApp.getState().select(run.context)}>{tr("Afficher « {{0}} »", run.title)}</button>
          )}
        </div>
      )}
    </section>
  );
}
