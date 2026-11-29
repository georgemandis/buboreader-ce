import type { SessionContext } from "../edition/context";
import type { Denied } from "../edition/commands";
import { remoteCommand } from "../edition/identity";
import { commandTree, findCommand } from "./registry";
import { parseConnect } from "./connect";
import { scriptData } from "./script-data";
import { usageLine } from "./help";
import type { ScriptInput } from "./scripts/common";
import { fishScript } from "./scripts/fish";
import { zshScript } from "./scripts/zsh";
import { bashScript } from "./scripts/bash";

// `completions <shell>`: a Tab-completion script for ssh, carrying the
// commands this key can see.

const SHELLS: Record<string, { script: (i: ScriptInput) => string; file: string }> = {
  zsh: { script: zshScript, file: "~/.bubo-completion.zsh" },
  fish: { script: fishScript, file: "~/.config/fish/conf.d/bubo.fish" },
  bash: { script: bashScript, file: "~/.bubo-completion.bash" },
};

function installText(connect: string): string {
  return `Tab completion for ${connect}. Run the line for your shell once, then open a new terminal.

fish:  ${connect} completions fish > ~/.config/fish/conf.d/bubo.fish
zsh:   ${connect} completions zsh > ~/.bubo-completion.zsh && echo 'source ~/.bubo-completion.zsh' >> ~/.zshrc
bash:  ${connect} completions bash > ~/.bubo-completion.bash && echo 'source ~/.bubo-completion.bash' >> ~/.bashrc

Connect through an alias in ~/.ssh/config? Add it: ${connect} completions fish --as myalias
In bash, Tab after --feed lists your feeds; typing part of a title first only works in zsh and fish.
In fish, Bubo's suggestions come first; fish's own ssh suggestions follow.
Faster lookups: add ControlMaster auto and ControlPersist 10m for this host in ~/.ssh/config.`;
}

/** args: [shell?] and any number of `--as <alias>`. No shell → the install instructions for all three.
 *  `connectLine` is how a reader connects; tests set it, everything else takes the edition's. */
export function cmdCompletions(ctx: SessionContext, args: string[], connectLine = remoteCommand()): string | Denied {
  const usage = { denied: usageLine(["completions"], findCommand(commandTree(ctx), ["completions"])!) };
  let shell: string | undefined;
  const aliases: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--as") {
      const alias = args[++i];
      if (!alias) return usage;
      aliases.push(alias);
    } else if (shell === undefined && !a.startsWith("-")) shell = a;
    else return usage;
  }
  if (shell === undefined) return installText(connectLine);
  const chosen = Object.hasOwn(SHELLS, shell) ? SHELLS[shell] : undefined;
  if (!chosen) return { denied: `Unknown shell: ${shell}. Shells: zsh, fish, bash` };
  const connect = parseConnect(connectLine);
  const as = aliases.map(a => ` --as ${a}`).join("");
  return chosen.script({
    data: scriptData(commandTree(ctx)),
    connect: { ...connect, hosts: [...connect.hosts, ...aliases] },
    installLine: `${connectLine} completions ${shell}${as} > ${chosen.file}`,
  });
}
