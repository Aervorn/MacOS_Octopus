import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleMinus } from "lucide-react";
import { useTr } from "../../i18n";
import { ipc, type CompletionStatus } from "../../lib/ipc";
import { useSession } from "../../terminal/session";

/**
 * État lu sur le Mac en ouvrant l'outil (Touch ID pour sudo, complétion du shell),
 * relu quand la commande lancée dans le terminal se termine.
 */
export function IntegrationStatus({ commandId }: { commandId: "touchid" | "completion" }) {
  const { tr } = useTr();
  const running = useSession((s) => s.running);
  const [touchid, setTouchid] = useState<boolean | null>(null);
  const [completion, setCompletion] = useState<CompletionStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const [reads, setReads] = useState(0);
  const wasRunning = useRef(running);

  // Relu quand une commande se termine (Activer, Désactiver, installation de la complétion)
  useEffect(() => {
    if (wasRunning.current && !running) setReads((n) => n + 1);
    wasRunning.current = running;
  }, [running]);

  // Lu à l'ouverture, même si une commande tourne ailleurs : c'est une simple lecture de fichiers
  useEffect(() => {
    const read = commandId === "touchid"
      ? ipc.moleTouchidStatus().then(setTouchid)
      : ipc.moleCompletionStatus().then(setCompletion);
    read.then(() => setFailed(false)).catch(() => setFailed(true));
  }, [commandId, reads]);

  if (failed) return <p className="muted small">{tr("État inconnu.")}</p>;

  let on: boolean | null = null;
  let label = "";
  let detail = "";
  if (commandId === "touchid" && touchid !== null) {
    on = touchid;
    label = touchid ? tr("Touch ID est activé pour sudo") : tr("Touch ID n'est pas activé pour sudo");
    detail = touchid ? tr("Le terminal te demande ton doigt au lieu du mot de passe administrateur.") : tr("« Activer » ajoute Touch ID dans /etc/pam.d/sudo_local (mot de passe demandé une fois).");
  } else if (commandId === "completion" && completion !== null) {
    const shell = completion.loginShell;
    const shells = completion.shells;
    on = shell ? shells.includes(shell) : shells.length > 0;
    label = on
      ? tr("Complétion installée ({{0}})", shells.join(", "))
      : shell ? tr("Complétion non installée pour {{0}}", shell) : tr("Complétion non installée");
    detail = on ? tr("Tab complète les commandes et options de mo dans un nouveau terminal.")
      : shells.length ? tr("Installée seulement pour : {{0}}.", shells.join(", ")) : tr("Lance la commande pour l'ajouter à la configuration de ton shell.");
  }
  if (on === null) return <p className="muted small"><span className="spinner dark" /> {tr("Lecture de l'état…")}</p>;

  return (
    <div className={`integration-status ${on ? "on" : "off"}`} role="status">
      {on ? <CircleCheck size={18} aria-hidden="true" /> : <CircleMinus size={18} aria-hidden="true" />}
      <div className="item-cell-text">
        <strong>{label}</strong>
        <span className="muted small">{detail}</span>
      </div>
    </div>
  );
}
