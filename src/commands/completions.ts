import type { SessionContext } from "../edition/context";
import type { Denied } from "../edition/commands";
import { remoteCommand } from "../edition/identity";
import { commandTree, type Invocation } from "./registry";
import { usageRefusal } from "./parse";
import { parseConnect } from "./connect";
import { scriptData } from "./script-data";
import type { ScriptInput } from "./scripts/common";
import { fishScript } from "./scripts/fish";
import { zshScript } from "./scripts/zsh";
import { bashScript } from "./scripts/bash";
import { installScript, type Place } from "./scripts/install";

// `completions <shell>`: a Tab-completion script for ssh, carrying the
// commands this key can see. `completions install [shell]`: a script for sh
// that writes that script into place.

/** `file` is where the installer puts the script, and `home` the same place as the manual line writes it. */
const SHELLS: Record<string, { script: (i: ScriptInput) => string; file: Place; home: string; rc?: Place }> = {
  zsh: { script: zshScript, file: { base: "home", path: ".bubo-completion.zsh" }, home: "~/.bubo-completion.zsh", rc: { base: "zdotdir", path: ".zshrc" } },
  fish: { script: fishScript, file: { base: "config", path: "fish/conf.d/bubo.fish" }, home: "~/.config/fish/conf.d/bubo.fish" },
  bash: { script: bashScript, file: { base: "home", path: ".bubo-completion.bash" }, home: "~/.bubo-completion.bash", rc: { base: "home", path: ".bashrc" } },
};

function installText(connect: string): string {
  return `Tab completion for ${connect}. Install it with one line, then open a new terminal:

  ${connect} completions install | sh

It picks your shell from $SHELL. To name one: ${connect} completions install zsh
Run it again any time to refresh.

Or by hand, the line for your shell:

fish:  ${connect} completions fish > ~/.config/fish/conf.d/bubo.fish
zsh:   ${connect} completions zsh > ~/.bubo-completion.zsh && echo 'source ~/.bubo-completion.zsh' >> ~/.zshrc
bash:  ${connect} completions bash > ~/.bubo-completion.bash && echo 'source ~/.bubo-completion.bash' >> ~/.bashrc

Connect through an alias in ~/.ssh/config? Add it: ${connect} completions install --as myalias | sh
In bash, Tab after --feed lists your feeds; typing part of a title first only works in zsh and fish.
In fish before 3.6, fish's own ssh suggestions appear alongside Bubo's.
When Tab asks the server, the connection stays open for a minute so the next Tab is quicker.`;
}

/** A host alias as ~/.ssh/config names one: letters, digits, dots, underscores and dashes, not starting with a dash.
 *  It is written into the scripts, so nothing else may pass. */
const HOST_ALIAS = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;
export const AS_REFUSAL = "--as takes a host alias";

export interface CompletionsRequest { shell?: string; install?: boolean; aliases?: string[] }

/** No shell and no install → the install instructions for all three. With install and no shell → an installer for all three.
 *  `connectLine` is how a reader connects; tests set it, everything else takes the edition's. */
export function cmdCompletions(ctx: SessionContext, { shell, install = false, aliases = [] }: CompletionsRequest, connectLine = remoteCommand()): string | Denied {
  if (shell === undefined && !install) return installText(connectLine);
  if (shell !== undefined && !Object.hasOwn(SHELLS, shell)) return { denied: `Unknown shell: ${shell}. Shells: zsh, fish, bash` };
  if (!aliases.every(a => HOST_ALIAS.test(a))) return { denied: AS_REFUSAL };
  const connect = parseConnect(connectLine);
  const as = aliases.map(a => ` --as ${a}`).join("");
  const scriptFor = (name: string) => SHELLS[name]!.script({
    data: scriptData(commandTree(ctx)),
    connect: { ...connect, hosts: [...connect.hosts, ...aliases] },
    installLine: `${connectLine} completions install ${name}${as} | sh`,
  });
  if (!install) return scriptFor(shell!);
  const targets = (shell === undefined ? Object.keys(SHELLS) : [shell]).map(name => {
    const { file, home, rc } = SHELLS[name]!;
    return { shell: name, script: scriptFor(name), file, rc: rc ? { file: rc, line: `source ${home}`, macLogin: name === "bash" } : undefined };
  });
  return installScript(targets, `${connectLine} completions install${as}`, `${connectLine} completions install zsh${as}`);
}

function run(inv: Invocation, install: boolean): string | Denied {
  const aliases = (inv.flags["--as"] as string[] | undefined) ?? [];
  if (!aliases.every(a => HOST_ALIAS.test(a))) return usageRefusal(inv.path, inv.command, AS_REFUSAL);
  return cmdCompletions(inv.ctx, { shell: inv.args[0], install, aliases });
}

/** `completions [shell] [--as <alias>]…` */
export const runCompletions = (inv: Invocation): string | Denied => run(inv, false);
/** `completions install [shell] [--as <alias>]…` */
export const runCompletionsInstall = (inv: Invocation): string | Denied => run(inv, true);
