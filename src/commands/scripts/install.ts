import { shQuote } from "./common";

// `completions install`: a POSIX sh script, for `<connect> completions install | sh`,
// that writes the completion script for the reader's shell and sources it.
//
// Everything is inside one function called on the last line, so a copy cut
// short (a dropped connection) is a syntax error or a missing command, and
// runs nothing. Each completion script is written to a temporary file beside
// its place and moved there, so a failure never leaves a half-written one.

export interface InstallTarget {
  shell: string;
  /** The script, exactly as `completions <shell>` prints it. */
  script: string;
  /** Where it goes, from $HOME, as "~/…". */
  file: string;
  /** The line added to this file (from $HOME) to source it, when the shell needs one. */
  rc?: { file: string; line: string };
}

/** A heredoc marker that is not a line of `text`. */
function marker(text: string): string {
  const lines = new Set(text.split("\n"));
  let m = "BUBO_SCRIPT_END";
  while (lines.has(m)) m += "_";
  return m;
}

const fromHome = (path: string) => `"$HOME"/${shQuote(path.replace(/^~\//, ""))}`;

/** `targets` holds one shell (it was named) or all three (chosen from $SHELL). `runLine` prints this
 *  script; `forceLine` prints one that names the shell. */
export function installScript(targets: InstallTarget[], runLine: string, forceLine: string): string {
  const forced = targets.length === 1 ? targets[0]!.shell : "";
  const names = targets.map(t => t.shell);
  const branches = targets.map(t => {
    const body = t.script.endsWith("\n") ? t.script : t.script + "\n";
    const end = marker(body);
    const rc = t.rc
      ? `    _bubo_rc ${fromHome(t.rc.file)} ${shQuote(t.rc.line)} || return 1
    _bubo_done=${shQuote(`Wrote ${t.file} and added it to ${t.rc.file}.`)}\n`
      : `    _bubo_done=${shQuote(`Wrote ${t.file}.`)}\n`;
    return `  ${t.shell})
    _bubo_file=${fromHome(t.file)}
    mkdir -p "\${_bubo_file%/*}" || return 1
    _bubo_tmp="\${_bubo_file%/*}/.bubo-install.$$"
    if ! cat > "$_bubo_tmp" <<'${end}'
${body}${end}
    then rm -f "$_bubo_tmp"; return 1
    fi
    mv -f "$_bubo_tmp" "$_bubo_file" || { rm -f "$_bubo_tmp"; return 1; }
${rc}    ;;`;
  }).join("\n");

  return `# Bubo Reader: installs Tab completion for ssh.
# Run: ${runLine} | sh

_bubo_install() {
  _bubo_shell=${shQuote(forced)}
  [ -n "$_bubo_shell" ] || _bubo_shell=\${SHELL##*/}
  case $_bubo_shell in
    ${names.join("|")}) ;;
    *)
      printf '%s\\n' ${shQuote(`Tab completion works in zsh, fish and bash. Name yours: ${forceLine}`)} >&2
      return 1 ;;
  esac
  if [ -z "\${HOME:-}" ]; then
    printf '%s\\n' 'HOME is not set.' >&2
    return 1
  fi

  # Add line $2 to file $1, unless it is there already.
  _bubo_rc() {
    if [ -f "$1" ] && grep -qxF -- "$2" "$1"; then return 0; fi
    if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then printf '\\n' >> "$1" || return 1; fi
    printf '%s\\n' "$2" >> "$1"
  }

  case $_bubo_shell in
${branches}
  esac
  printf '%s\\n' "$_bubo_done" 'Open a new terminal to use it.'
}

_bubo_install
`;
}
