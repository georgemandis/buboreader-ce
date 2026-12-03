import { template, shQuote, cacheFiles, DATA_END, LOOKUP_OPTIONS, SHARE_MASTER, SHARE_PERSIST, SOCKET_MAX, SOCKET_CHARS, WATCHDOG, type ScriptInput } from "./common";
import { commandDigest } from "../script-data";

// The zsh completion script, sourced from ~/.zshrc after compinit.
//
// It binds ssh to _bubo_ssh, which completes a Bubo command line itself and
// hands every other one to _ssh untouched. (It does not redefine _ssh: zsh's
// own _ssh redefines itself the first time it runs, which would drop a
// wrapper of that name after one Tab press.) Every value from the data block
// or the server is handled as a quoted parameter: never eval'd, word-split or
// globbed, and compadd escapes what it inserts.

export function zshScript(i: ScriptInput): string {
  if (i.data.split("\n").includes(DATA_END)) throw new Error("data holds the end marker");
  const cache = cacheFiles(i.connect);
  const digest = commandDigest(i.data);
  return template`# Bubo Reader: Tab completion for ssh, commands ${digest}.
# Refresh: ${i.installLine.replace(/\n/g, " ")}

typeset -ga _bubo_hosts _bubo_w _bubo_opts _bubo_rest _bubo_out _bubo_desc _bubo_cm
_bubo_hosts=(${i.connect.hosts.map(shQuote).join(" ")})
typeset -g _bubo_port=${shQuote(i.connect.port ?? "")}
typeset -g _bubo_digest=${shQuote(digest)}
typeset -g _bubo_refresh=${shQuote(i.installLine)}
typeset -g _bubo_digest_file=${shQuote(cache.digest)}
typeset -g _bubo_checked_file=${shQuote(cache.checked)}
typeset -g _bubo_host _bubo_cur _bubo_data _bubo_tab=$'\t'
IFS= read -r -d '' _bubo_data <<'${DATA_END}' || true
${i.data}
${DATA_END}

# Is this a Bubo command line, with the cursor past the host? Sets
# _bubo_opts (the typed ssh options a lookup may reuse: -p -i -l -o -F -J
# with their arguments, -4 -6; nothing else), _bubo_host (as typed),
# _bubo_rest (the words after the host, before the cursor) and _bubo_cur.
_bubo_is_bubo() {
  emulate -L zsh
  local -a w
  w=("\${(@Q)words[1,CURRENT-1]}")
  _bubo_cur=\${(Q)PREFIX}
  _bubo_opts=() _bubo_rest=()
  local n=\${#w} i=2 j word c value port='' bare k
  while (( i <= n )); do
    word=\${w[i]}
    if [[ $word == -- ]]; then (( i++ )); break; fi
    [[ $word == -?* ]] || break
    for (( j = 2; j <= \${#word}; j++ )); do
      c=\${word[j]}
      [[ $c == [46] ]] && _bubo_opts+=(-$c)
      if [[ BbcDEeFIiJLlmOopQRSWw == *"$c"* ]]; then
        value=\${word[j+1,-1]}
        if [[ -z $value ]]; then
          (( i++ ))
          (( i <= n )) || return 1
          value=\${w[i]}
        fi
        [[ $c == p ]] && port=$value
        [[ $c == [pilFJo] ]] && _bubo_opts+=(-$c "$value")
        break
      fi
    done
    (( i++ ))
  done
  (( i <= n )) || return 1
  _bubo_host=\${w[i]}
  bare=\${_bubo_host##*@}
  for (( k = 1; k <= \${#_bubo_hosts}; k++ )); do
    [[ $bare == "\${_bubo_hosts[k]}" ]] || continue
    # The connect line's own host must come with its port; an alias need not.
    if (( k != 1 )) || [[ -z $_bubo_port || $port == "$_bubo_port" ]]; then
      _bubo_rest=("\${(@)w[i+1,n]}")
      return 0
    fi
  done
  return 1
}

# The data rows under path $1 of kind $2 (and named $3, when given): names in
# _bubo_rn, values in _bubo_rv, last fields in _bubo_rs.
_bubo_rows() {
  emulate -L zsh
  local line
  local -a f
  _bubo_rn=() _bubo_rv=() _bubo_rs=()
  for line in "\${(@f)_bubo_data}"; do
    f=("\${(@ps:\t:)line}")
    [[ \${f[1]} == "$1" && \${f[2]} == "$2" ]] || continue
    (( $# < 3 )) || [[ \${f[3]} == "$3" ]] || continue
    _bubo_rn+=("\${f[3]}") _bubo_rv+=("\${f[4]}") _bubo_rs+=("\${f[5]}")
  done
}

# $1 in single quotes for the server's splitter.
_bubo_quote() {
  local q="'\\''"
  REPLY="'\${1//\'/$q}'"
}

_bubo_timeout() {
  emulate -L zsh
  if (( $+commands[timeout] )); then reply=(timeout 3)
  elif (( $+commands[gtimeout] )); then reply=(gtimeout 3)
  else reply=(sh -c ${shQuote(WATCHDOG)} sh)
  fi
}

# The options that share one connection among lookups with the same host and
# options, in _bubo_cm: none unless ~/.ssh is there and the socket's path is
# short and plain enough for ssh to create it.
_bubo_share() {
  emulate -L zsh
  local key sock
  _bubo_cm=()
  [[ -n $HOME && -d $HOME/.ssh ]] || return 0
  (( $+commands[cksum] )) || return 0
  key=$(printf '%s ' "$_bubo_host" "\${_bubo_opts[@]}" | cksum 2>/dev/null) || return 0
  key=\${key%%[^0123456789]*}
  [[ -n $key ]] || return 0
  sock=$HOME/.ssh/bubo-$key
  (( \${#sock} <= ${SOCKET_MAX} )) || return 0
  [[ $sock == *[^${SOCKET_CHARS}]* ]] && return 0
  _bubo_cm=(${SHARE_MASTER} -o "ControlPath=$sock" ${SHARE_PERSIST})
}

# Ask the server for the values at the cursor: _bubo_out and _bubo_desc.
_bubo_live() {
  emulate -L zsh
  local -a args to
  local word out line
  for word in "\${_bubo_rest[@]}" "=$_bubo_cur"; do _bubo_quote "$word"; args+=("$REPLY"); done
  _bubo_timeout; to=("\${reply[@]}"); _bubo_share
  out=$("\${to[@]}" ssh ${LOOKUP_OPTIONS} "\${_bubo_cm[@]}" "\${_bubo_opts[@]}" "$_bubo_host" __complete "\${args[@]}" 2>/dev/null </dev/null) || return 0
  [[ -n $out ]] || return 0
  for line in "\${(@f)out}"; do
    [[ -n $line ]] || continue
    _bubo_out+=("\${line%%$_bubo_tab*}")
    if [[ $line == *$_bubo_tab* ]]; then _bubo_desc+=("\${line%%$_bubo_tab*} -- \${line#*$_bubo_tab}")
    else _bubo_desc+=("\${line}")
    fi
  done
  _bubo_check_digest
}

# At most once a day, after a lookup that worked: ask the server the digest of
# the commands this key can see, in the background, for the hint printed when this file is next sourced.
_bubo_check_digest() {
  emulate -L zsh
  local dir=\${XDG_CACHE_HOME:-$HOME/.cache}/bubo today last=''
  local -a to
  today=$(date +%Y-%m-%d 2>/dev/null) || return 0
  [[ -r $dir/$_bubo_checked_file ]] && IFS= read -r last < $dir/$_bubo_checked_file
  [[ $last == $today ]] && return 0
  mkdir -p $dir 2>/dev/null && print -r -- $today > $dir/$_bubo_checked_file 2>/dev/null || return 0
  _bubo_timeout; to=("\${reply[@]}"); _bubo_share
  (
    v=$("\${to[@]}" ssh ${LOOKUP_OPTIONS} "\${_bubo_cm[@]}" "\${_bubo_opts[@]}" "$_bubo_host" __complete "'--version'" 2>/dev/null </dev/null) || exit 0
    [[ -n $v && $v != *[^A-Za-z0-9.+-]* ]] || exit 0
    print -r -- $v > $dir/$_bubo_digest_file.tmp && mv -f $dir/$_bubo_digest_file.tmp $dir/$_bubo_digest_file
  ) >/dev/null 2>&1 </dev/null &!
}

# $1 is a value list from the data: "@" asks the server, "a,b,c" is fixed.
_bubo_values() {
  emulate -L zsh
  case $1 in
    ''|'=') ;;
    '@') _bubo_live ;;
    *) _bubo_fixed+=("\${(@s:,:)1}") ;;
  esac
}

# Walk the words after the host through the data, as the server's
# __complete does, and collect what fits at the cursor: commands and flags
# in _bubo_out/_bubo_desc as "name -- summary", fixed values in _bubo_fixed.
_bubo_candidates() {
  emulate -L zsh
  local cmdpath='' argpath='' word pending='' command=0 positionals=0 awaiting=0 n
  for word in "\${_bubo_rest[@]}"; do
    if (( awaiting )); then awaiting=0; continue; fi
    _bubo_rn=()
    (( command )) && [[ $word == -?* ]] && _bubo_rows "$cmdpath" f "$word"
    if [[ $word == --* ]] || (( \${#_bubo_rn} )); then
      if (( \${#_bubo_rn} )) && [[ -n \${_bubo_rv[1]} ]]; then awaiting=1; pending=\${_bubo_rv[1]}; fi
      # A flag that changes what the arguments are: from here on they are the ones listed under it.
      if (( command )); then
        _bubo_rows "$cmdpath" w "\${word%%=*}"
        (( \${#_bubo_rn} )) && argpath="$cmdpath \${word%%=*}"
      fi
      continue
    fi
    if (( positionals == 0 )); then
      _bubo_rows "$cmdpath" c "$word"
      if (( \${#_bubo_rn} )); then cmdpath=\${cmdpath:+$cmdpath }$word; command=1; continue; fi
    fi
    (( command )) || return 0
    (( positionals++ ))
  done

  if (( awaiting )); then _bubo_values "$pending"; return 0; fi
  if [[ $_bubo_cur == -* ]]; then
    (( command )) || return 0
    _bubo_rows "$cmdpath" f
    _bubo_names=("\${_bubo_rn[@]}") _bubo_summaries=("\${_bubo_rs[@]}")
    return 0
  fi
  if (( positionals == 0 )); then
    _bubo_rows "$cmdpath" c
    _bubo_names=("\${_bubo_rn[@]}") _bubo_summaries=("\${_bubo_rs[@]}")
  fi
  if (( command )); then
    _bubo_rows "\${argpath:-$cmdpath}" a
    n=\${#_bubo_rn}
    if (( positionals < n )); then _bubo_values "\${_bubo_rv[positionals+1]}"
    elif (( n )) && [[ \${_bubo_rs[n]} == repeat ]]; then _bubo_values "\${_bubo_rv[n]}"
    fi
  fi
}

_bubo_complete() {
  emulate -L zsh
  local -a _bubo_rn _bubo_rv _bubo_rs _bubo_names _bubo_summaries _bubo_fixed _bubo_show
  local width k
  _bubo_out=() _bubo_desc=()
  _bubo_candidates
  if (( \${#_bubo_names} )); then
    width=0
    for k in "\${_bubo_names[@]}"; do (( \${#k} > width )) && width=\${#k}; done
    for (( k = 1; k <= \${#_bubo_names}; k++ )); do
      _bubo_show+=("\${(r:width:)_bubo_names[k]} -- \${_bubo_summaries[k]}")
    done
    compadd -V bubo-commands -l -d _bubo_show -- "\${_bubo_names[@]}"
  fi
  (( \${#_bubo_fixed} )) && compadd -V bubo-values -- "\${_bubo_fixed[@]}"
  # Live values were matched by the server, against titles as well as
  # addresses: offer them all, in the server's order.
  (( \${#_bubo_out} )) && compadd -U -V bubo-live -l -d _bubo_desc -- "\${_bubo_out[@]}"
  return 0
}

_bubo_ssh() {
  if _bubo_is_bubo; then
    _bubo_complete
  else
    _ssh "$@"
  fi
}

# Without compinit (no ~/.zshrc, say), start the completion system first.
if ! (( $+functions[compdef] )); then
  autoload -Uz compinit && compinit -i
fi
(( $+functions[compdef] )) && compdef _bubo_ssh ssh

if [[ -o interactive ]]; then
  () {
    local seen='' dir=\${XDG_CACHE_HOME:-$HOME/.cache}/bubo
    [[ -r $dir/$_bubo_digest_file ]] && IFS= read -r seen < $dir/$_bubo_digest_file
    if [[ -n $seen && $seen != "$_bubo_digest" ]]; then
      print -r -- "Bubo's commands have changed. Refresh completions: $_bubo_refresh" >&2
    fi
  }
fi
`;
}
