import { shQuote } from "./common";

// `completions install`: a POSIX sh script, for `<connect> completions install | sh`,
// that writes the completion script for the reader's shell and sources it.
//
// Everything is inside one function called on the last line, so a copy cut
// short (a dropped connection) is a syntax error or a missing command, and
// runs nothing. Each completion script is written to a temporary file beside
// its place and moved there, so a failure never leaves a half-written one; a
// place that is a symlink (dotfiles kept elsewhere) keeps the link, and the
// file it points to gets the script.

/** Where a path starts: $HOME, zsh's ${ZDOTDIR:-$HOME}, or ${XDG_CONFIG_HOME:-$HOME/.config}. */
export type Base = "home" | "zdotdir" | "config";
export interface Place { base: Base; path: string }

const BASES: Record<Base, string> = {
  home: `"$HOME"`,
  zdotdir: `"\${ZDOTDIR:-$HOME}"`,
  config: `"\${XDG_CONFIG_HOME:-$HOME/.config}"`,
};

/** `place` as an sh word. */
export const placeWord = (place: Place) => `${BASES[place.base]}/${shQuote(place.path)}`;

export interface InstallTarget {
  shell: string;
  /** The script, exactly as `completions <shell>` prints it. */
  script: string;
  /** Where it goes. */
  file: Place;
  /** The line added to this file to source it, when the shell needs one. With `macLogin`, on macOS
   *  (where a login bash, as Terminal opens, reads no ~/.bashrc) the first login file that exists
   *  of ~/.bash_profile, ~/.bash_login and ~/.profile gets it too, unless it mentions .bashrc;
   *  with none of them, ~/.bash_profile is made. */
  rc?: { file: Place; line: string; macLogin?: boolean };
}

/** A heredoc marker that is not a line of `text`. */
function marker(text: string): string {
  const lines = new Set(text.split("\n"));
  let m = "BUBO_SCRIPT_END";
  while (lines.has(m)) m += "_";
  return m;
}

/** `targets` holds one shell (it was named) or all three (chosen from $SHELL). `runLine` prints this
 *  script; `forceLine` prints one that names the shell. */
export function installScript(targets: InstallTarget[], runLine: string, forceLine: string): string {
  const forced = targets.length === 1 ? targets[0]!.shell : "";
  const names = targets.map(t => t.shell);
  const branches = targets.map(t => {
    const body = t.script.endsWith("\n") ? t.script : t.script + "\n";
    const end = marker(body);
    const login = t.rc?.macLogin
      ? `    if [ "$(uname 2>/dev/null)" = Darwin ]; then
      _bubo_login=
      for _bubo_f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
        if [ -e "$_bubo_f" ]; then _bubo_login=$_bubo_f; break; fi
      done
      [ -n "$_bubo_login" ] || _bubo_login="$HOME/.bash_profile"
      if ! { [ -f "$_bubo_login" ] && grep -qF .bashrc "$_bubo_login"; }; then
        _bubo_line=${shQuote(t.rc.line)}
        # ~/.profile is read by other shells too: only bash takes the line there.
        case $_bubo_login in */.profile) _bubo_line=${shQuote(`[ -z "\${BASH_VERSION:-}" ] || ${t.rc.line}`)} ;; esac
        _bubo_rc "$_bubo_login" "$_bubo_line" || return 1
        _bubo_done="$_bubo_done and $(_bubo_show "$_bubo_login")"
      fi
    fi\n`
      : "";
    const rc = t.rc
      ? `    _bubo_rcfile=${placeWord(t.rc.file)}
    _bubo_rc "$_bubo_rcfile" ${shQuote(t.rc.line)} || return 1
    _bubo_done="Wrote $(_bubo_show "$_bubo_file") and added it to $(_bubo_show "$_bubo_rcfile")"
${login}`
      : `    _bubo_done="Wrote $(_bubo_show "$_bubo_file")"\n`;
    return `  ${t.shell})
    _bubo_file=${placeWord(t.file)}
    mkdir -p "\${_bubo_file%/*}" || return 1
    _bubo_tmp="\${_bubo_file%/*}/.bubo-install.$$"
    if ! cat > "$_bubo_tmp" <<'${end}'
${body}${end}
    then rm -f "$_bubo_tmp"; return 1
    fi
    if [ -L "$_bubo_file" ]; then
      cat "$_bubo_tmp" > "$_bubo_file" || { rm -f "$_bubo_tmp"; return 1; }
      rm -f "$_bubo_tmp"
    else
      mv -f "$_bubo_tmp" "$_bubo_file" || { rm -f "$_bubo_tmp"; return 1; }
    fi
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

  # Add line $2 to file $1, unless it is there already. The file's folder
  # (a $ZDOTDIR not made yet, say) is made first.
  _bubo_rc() {
    if [ -f "$1" ] && grep -qxF -- "$2" "$1"; then return 0; fi
    mkdir -p "\${1%/*}" || return 1
    if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then printf '\\n' >> "$1" || return 1; fi
    printf '%s\\n' "$2" >> "$1"
  }

  # Path $1, as ~/… when it is under $HOME.
  _bubo_show() {
    case $1 in
      "$HOME"/*) printf '~/%s' "\${1#"$HOME"/}" ;;
      *) printf '%s' "$1" ;;
    esac
  }

  case $_bubo_shell in
${branches}
  esac
  printf '%s\\n' "$_bubo_done." 'Open a new terminal to use it.'
}

_bubo_install
`;
}
