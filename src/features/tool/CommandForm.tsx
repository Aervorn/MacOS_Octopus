import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Play } from "lucide-react";
import { useTr } from "../../i18n";
import { useApp } from "../../app/store";
import { ipc, type Command, type CommandInput, type CommandOption, type Preview } from "../../lib/ipc";
import { shellJoin, shellQuote } from "../../lib/shell";
import { useSession } from "../../terminal/session";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useSettings } from "../../lib/settings";

export const DRY_RUN = "--dry-run";

/** Commandes dont l'aperçu est coché par défaut : celles qu'on peut régler dans les Réglages. */
export function hasDryRunDefault(command: Command) {
  return (command.options ?? []).some((o) => o.flag === DRY_RUN && o.type === "toggle" && o.default === true);
}

/** Valeurs par défaut déclarées dans le manifeste (l'aperçu peut être décoché dans les Réglages). */
export function defaults(command: Command, dryRunOff: boolean): CommandInput {
  const input: CommandInput = { toggles: {}, values: {}, positional: "" };
  for (const option of command.options ?? []) {
    if (option.type === "toggle") input.toggles[option.flag] = option.flag === DRY_RUN && dryRunOff ? false : option.default === true;
    else input.values[option.flag] = option.default == null ? "" : String(option.default);
  }
  return input;
}

/** Coche une option et décoche celles qui lui sont incompatibles, dans les deux sens. */
function setToggle(input: CommandInput, command: Command, flag: string, on: boolean): CommandInput {
  const toggles = { ...input.toggles, [flag]: on };
  if (on) {
    const options = command.options ?? [];
    const own = options.find((o) => o.flag === flag)?.excludes ?? [];
    for (const option of options) {
      if (option.flag !== flag && ((option.excludes ?? []).includes(flag) || own.includes(option.flag))) {
        toggles[option.flag] = false;
      }
    }
  }
  return { ...input, toggles };
}

async function choosePath(): Promise<string | null> {
  const chosen = await open({ directory: true, multiple: false });
  return typeof chosen === "string" ? chosen : null;
}

/** Fiche d'une commande Mole : options, ligne générée, lancement (portage de CommandView.swift). */
export function CommandForm({ command }: { command: Command }) {
  const { tr } = useTr();
  const { mole, selection, refreshMole } = useApp();
  const { running, start } = useSession();
  const dryRunOff = useSettings((s) => s.dryRunOff.includes(command.id));
  const [input, setInput] = useState<CommandInput>(() => defaults(command, dryRunOff && hasDryRunDefault(command)));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let current = true;
    ipc.molePreview(command.id, input)
      .then((p) => { if (current) { setPreview(p); setInvalid(null); } })
      .catch((e) => { if (current) setInvalid(String(e)); });
    return () => { current = false; };
  }, [command.id, input]);

  const installed = mole?.state === "installed";
  const disabled = running || !installed || !preview || invalid !== null;
  const live = preview?.liveRun ?? false;
  const dangerous = preview?.dangerous ?? false;

  // Mise à jour de Mole installé avec Homebrew : c'est brew qui fait le travail
  const brew = mole?.state === "installed" ? mole.brew : null;
  const isBrewUpdate = command.mode === "update" && preview?.arguments[0] === "update" && brew !== null;
  const line = isBrewUpdate && brew
    ? `${shellQuote(brew)} update && ${shellQuote(brew)} upgrade mole`
    : "mo " + shellJoin(preview?.arguments ?? command.argv);

  // Les commandes de la section Réglages (mise à jour, Touch ID…) peuvent changer Mole lui-même
  const onEnd = command.category === "settings" ? () => { refreshMole(); } : undefined;

  const launch = (actionId: string | null = null) => {
    const args = actionId ? command.actions?.find((a) => a.id === actionId)?.argv ?? [] : preview?.arguments ?? [];
    start("mo " + shellJoin(args), selection, ipc.moleRun(command.id, input, actionId), onEnd);
  };
  const requestLaunch = () => {
    if (disabled) return;
    if (live || dangerous) setConfirming(true);
    else launch();
  };

  // ⌘⏎ lance la commande, comme dans l'app Swift
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key === "Enter") { e.preventDefault(); requestLaunch(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const options = command.options ?? [];
  const toggles = options.filter((o) => o.type === "toggle");
  const fields = options.filter((o) => o.type !== "toggle");

  const field = (option: CommandOption) => (
    <label key={option.flag} className="field">
      <span>{tr(option.label)}</span>
      <input
        className="input mono" value={input.values[option.flag] ?? ""} placeholder={option.flag}
        inputMode={option.type === "number" ? "decimal" : undefined} spellCheck={false}
        onChange={(e) => setInput({ ...input, values: { ...input.values, [option.flag]: e.target.value } })}
      />
      {option.type === "path" && (
        <button className="button" onClick={async () => {
          const path = await choosePath();
          if (path) setInput({ ...input, values: { ...input.values, [option.flag]: path } });
        }}>{tr("Choisir…")}</button>
      )}
    </label>
  );

  const missing = mole?.state === "missing";

  return (
    <div className="command-form">
      {missing && (
        <div className="notice notice-row mole-missing" role="alert">
          <span>{tr("Mole n'est pas installé : cet outil a besoin de lui.")}</span>
          <button className="button small primary" disabled={running} onClick={() => start(tr("Installation de Mole"), selection, ipc.moleInstall(), refreshMole)}>{tr("Installer Mole")}</button>
        </div>
      )}
      {command.positional && (
        <label className="field">
          <span className="sr-only">{tr(command.positional.label)}</span>
          <input
            className="input grow" value={input.positional} placeholder={tr(command.positional.label)} spellCheck={false}
            onChange={(e) => setInput({ ...input, positional: e.target.value })}
          />
          {command.positional.type === "path" && (
            <button className="button" onClick={async () => {
              const path = await choosePath();
              if (path) setInput({ ...input, positional: path });
            }}>{tr("Choisir…")}</button>
          )}
        </label>
      )}

      {toggles.length > 0 && (
        <div className="toggle-grid">
          {toggles.map((option) => (
            <label key={option.flag} className="toggle" title={option.flag}>
              <input type="checkbox" checked={input.toggles[option.flag] ?? false}
                onChange={(e) => setInput(setToggle(input, command, option.flag, e.target.checked))} />
              <span className={option.danger ? "danger" : ""}>{tr(option.label)}</span>
            </label>
          ))}
        </div>
      )}
      {fields.map(field)}

      <code className="command-line selectable">{line}</code>
      {invalid && <p className="danger" role="alert">{invalid}</p>}

      <div className="form-buttons">
        <button className={`button primary ${live ? "danger-fill" : ""}`} onClick={requestLaunch} disabled={disabled}>
          <Play size={14} aria-hidden="true" />
          {live ? tr("Lancer") : command.destructive ? tr("Lancer l'aperçu") : tr("Lancer")}
          <kbd>⌘⏎</kbd>
        </button>
        {(command.actions ?? []).map((action) => (
          <button key={action.id} className="button" onClick={() => launch(action.id)} disabled={running || !installed}>{tr(action.title)}</button>
        ))}
      </div>

      <ConfirmDialog
        open={confirming}
        title={tr("Lancer « {{0}} » pour de vrai ?", tr(command.title))}
        message={dangerous
          ? tr("Une option dangereuse est cochée : les fichiers ne passeront pas forcément par la Corbeille.")
          : tr("L'aperçu (--dry-run) est désactivé : Mole va modifier ton Mac.")}
        confirmLabel={tr("Lancer")}
        onConfirm={() => { setConfirming(false); launch(); }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
