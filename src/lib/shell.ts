// Affichage d'une ligne de commande, comme Shell.quote en Swift et shell_quote en Rust.
// Sert uniquement à montrer la commande : c'est Rust qui construit celle qui est exécutée.

export function shellQuote(argument: string): string {
  if (argument !== "" && /^[\p{L}\p{N}\-_./=:@%+,~]+$/u.test(argument)) return argument;
  return "'" + argument.replace(/'/g, "'\\''") + "'";
}

export const shellJoin = (args: string[]) => args.map(shellQuote).join(" ");
