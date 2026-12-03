import { template, shQuote, cacheFiles, DATA_END, LOOKUP_OPTIONS, SHARE_MASTER, SHARE_PERSIST, SOCKET_MAX, SOCKET_CHARS, WATCHDOG, type ScriptInput } from "./common";
import { commandDigest } from "../script-data";

// The bash completion script. Written for bash 3.2 (the macOS /bin/bash):
// indexed arrays only, no mapfile, no ${var,,}, no namerefs.
//
// The command line is read from COMP_LINE with a small tokenizer of its own
// rather than COMP_WORDS, which bash splits at ":" and "=" as well as spaces.
// Every value from the data block or the server is handled as a quoted
// parameter: never eval'd, word-split or globbed.

export function bashScript(i: ScriptInput): string {
  if (i.data.split("\n").includes(DATA_END)) throw new Error("data holds the end marker");
  const cache = cacheFiles(i.connect);
  const digest = commandDigest(i.data);
  return template`# Bubo Reader: Tab completion for ssh, commands ${digest}.
# Refresh: ${i.installLine.replace(/\n/g, " ")}

_bubo_hosts=(${i.connect.hosts.map(shQuote).join(" ")})
_bubo_port=${shQuote(i.connect.port ?? "")}
_bubo_digest=${shQuote(digest)}
_bubo_refresh=${shQuote(i.installLine)}
_bubo_digest_file=${shQuote(cache.digest)}
_bubo_checked_file=${shQuote(cache.checked)}
_bubo_tab=$'\t'
IFS= read -r -d '' _bubo_data <<'${DATA_END}' || true
${i.data}
${DATA_END}

# Split $1 the way the shell will: on unquoted blanks, minding quotes and
# backslashes. Leaves the words in _bubo_w; the last one is the word under
# the cursor ("" after a blank). For that word: _bubo_open is 1 when it ends
# inside an open quote, and _bubo_brk is the length of its value up to and
# including its last break character (from COMP_WORDBREAKS) that is neither
# quoted nor escaped, "" when there is none: the place readline breaks it.
_bubo_split() {
  local line=$1 n=\${#1} i=0 c word='' inword=0 quote='' breaks=\${COMP_WORDBREAKS-:=}
  _bubo_w=(); _bubo_open=0; _bubo_brk=''
  while [ "$i" -lt "$n" ]; do
    c=\${line:i:1}
    if [ -n "$quote" ]; then
      if [ "$c" = "$quote" ]; then quote=''
      elif [ "$quote" = '"' ] && [ "$c" = '\' ]; then i=$((i + 1)); word=$word\${line:i:1}
      else word=$word$c
      fi
    else
      case $c in
        ' '|"$_bubo_tab") if [ "$inword" = 1 ]; then _bubo_w[\${#_bubo_w[@]}]=$word; word=''; inword=0; _bubo_brk=''; fi ;;
        "'"|'"') quote=$c; inword=1 ;;
        '\') i=$((i + 1)); word=$word\${line:i:1}; inword=1 ;;
        *) word=$word$c; inword=1; case $breaks in *"$c"*) _bubo_brk=\${#word} ;; esac ;;
      esac
    fi
    i=$((i + 1))
  done
  [ -n "$quote" ] && _bubo_open=1
  _bubo_w[\${#_bubo_w[@]}]=$word
}

# Is this a Bubo command line, with the cursor past the host? Sets
# _bubo_opts (the typed ssh options a lookup may reuse: -p -i -l -o -F -J
# with their arguments, -4 -6; nothing else), _bubo_host (as typed),
# _bubo_rest (the words after the host, before the cursor) and _bubo_cur.
_bubo_find_host() {
  local n=$((\${#_bubo_w[@]} - 1)) i=1 j w c value port='' bare k
  _bubo_opts=(); _bubo_rest=()
  _bubo_cur=\${_bubo_w[n]}
  while [ "$i" -lt "$n" ]; do
    w=\${_bubo_w[i]}
    case $w in
      --) i=$((i + 1)); break ;;
      -?*)
        j=1
        while [ "$j" -lt "\${#w}" ]; do
          c=\${w:j:1}
          case $c in
            4|6) _bubo_opts[\${#_bubo_opts[@]}]=-$c ;;
            [BbcDEeFIiJLlmOopQRSWw])
              value=\${w:j+1}
              if [ -z "$value" ]; then
                i=$((i + 1))
                [ "$i" -lt "$n" ] || return 1
                value=\${_bubo_w[i]}
              fi
              [ "$c" = p ] && port=$value
              case $c in
                p|i|l|o|F|J) _bubo_opts[\${#_bubo_opts[@]}]=-$c; _bubo_opts[\${#_bubo_opts[@]}]=$value ;;
              esac
              break ;;
          esac
          j=$((j + 1))
        done ;;
      *) break ;;
    esac
    i=$((i + 1))
  done
  [ "$i" -lt "$n" ] || return 1
  _bubo_host=\${_bubo_w[i]}
  bare=\${_bubo_host##*@}
  k=0
  while [ "$k" -lt "\${#_bubo_hosts[@]}" ]; do
    if [ "$bare" = "\${_bubo_hosts[k]}" ]; then
      if [ "$k" != 0 ] || [ -z "$_bubo_port" ] || [ "$port" = "$_bubo_port" ]; then
        i=$((i + 1))
        while [ "$i" -lt "$n" ]; do _bubo_rest[\${#_bubo_rest[@]}]=\${_bubo_w[i]}; i=$((i + 1)); done
        return 0
      fi
    fi
    k=$((k + 1))
  done
  return 1
}

# The data rows under path $1 of kind $2: names in _bubo_rn, values in
# _bubo_rv, last fields in _bubo_rs.
_bubo_rows() {
  local line rest
  _bubo_rn=(); _bubo_rv=(); _bubo_rs=()
  while IFS= read -r line; do
    [ "\${line%%"$_bubo_tab"*}" = "$1" ] || continue
    rest=\${line#*"$_bubo_tab"}
    [ "\${rest%%"$_bubo_tab"*}" = "$2" ] || continue
    rest=\${rest#*"$_bubo_tab"}
    _bubo_rn[\${#_bubo_rn[@]}]=\${rest%%"$_bubo_tab"*}; rest=\${rest#*"$_bubo_tab"}
    _bubo_rv[\${#_bubo_rv[@]}]=\${rest%%"$_bubo_tab"*}
    _bubo_rs[\${#_bubo_rs[@]}]=\${rest#*"$_bubo_tab"}
  done <<< "$_bubo_data"
}

# Index of name $1 in _bubo_rn, in _bubo_k; status 1 when absent.
_bubo_index() {
  _bubo_k=0
  while [ "$_bubo_k" -lt "\${#_bubo_rn[@]}" ]; do
    [ "\${_bubo_rn[_bubo_k]}" = "$1" ] && return 0
    _bubo_k=$((_bubo_k + 1))
  done
  return 1
}

_bubo_offer() {
  case $1 in "$_bubo_cur"*) _bubo_out[\${#_bubo_out[@]}]=$1 ;; esac
}

# $1 in single quotes for the server's splitter, in _bubo_q.
_bubo_quote() {
  local s=$1 out=''
  while :; do
    case $s in
      *"'"*) out=$out\${s%%"'"*}"'\\''"; s=\${s#*"'"} ;;
      *) break ;;
    esac
  done
  _bubo_q="'$out$s'"
}

# What runs ssh: under a 3-second limit, from timeout, gtimeout or a watchdog in sh.
_bubo_timeout() {
  _bubo_to=(sh -c ${shQuote(WATCHDOG)} sh)
  if command -v timeout >/dev/null 2>&1; then _bubo_to=(timeout 3)
  elif command -v gtimeout >/dev/null 2>&1; then _bubo_to=(gtimeout 3)
  fi
}

# The options that share one connection among lookups with the same host and
# options, in _bubo_cm: none unless ~/.ssh is there and the socket's path is
# short and plain enough for ssh to create it.
_bubo_share() {
  local key sock
  _bubo_cm=()
  [ -n "\${HOME:-}" ] && [ -d "$HOME/.ssh" ] || return 0
  command -v cksum >/dev/null 2>&1 || return 0
  key=$(printf '%s ' "$_bubo_host" \${_bubo_opts[@]+"\${_bubo_opts[@]}"} | cksum 2>/dev/null) || return 0
  key=\${key%%[!0123456789]*}
  [ -n "$key" ] || return 0
  sock=$HOME/.ssh/bubo-$key
  [ "\${#sock}" -le ${SOCKET_MAX} ] || return 0
  case $sock in *[!${SOCKET_CHARS}]*) return 0 ;; esac
  _bubo_cm=(${SHARE_MASTER} -o "ControlPath=$sock" ${SHARE_PERSIST})
}

# Ask the server for the values at the cursor.
_bubo_live() {
  local args=() i=0 out line
  while [ "$i" -lt "\${#_bubo_rest[@]}" ]; do
    _bubo_quote "\${_bubo_rest[i]}"; args[\${#args[@]}]=$_bubo_q; i=$((i + 1))
  done
  _bubo_quote "=$_bubo_cur"; args[\${#args[@]}]=$_bubo_q
  _bubo_timeout; _bubo_share
  out=$("\${_bubo_to[@]}" ssh ${LOOKUP_OPTIONS} \${_bubo_cm[@]+"\${_bubo_cm[@]}"} \${_bubo_opts[@]+"\${_bubo_opts[@]}"} "$_bubo_host" __complete "\${args[@]}" 2>/dev/null </dev/null) || return 0
  [ -n "$out" ] || return 0
  while IFS= read -r line; do
    [ -n "$line" ] && _bubo_offer "\${line%%"$_bubo_tab"*}"
  done <<< "$out"
  _bubo_check_digest
}

# At most once a day, after a lookup that worked: ask the server the digest of
# the commands this key can see, in the background, for the hint printed when this file is next sourced.
_bubo_check_digest() {
  local dir=\${XDG_CACHE_HOME:-$HOME/.cache}/bubo today last=''
  today=$(date +%Y-%m-%d 2>/dev/null) || return 0
  [ -r "$dir/$_bubo_checked_file" ] && IFS= read -r last < "$dir/$_bubo_checked_file"
  [ "$last" = "$today" ] && return 0
  mkdir -p "$dir" 2>/dev/null && printf '%s\n' "$today" > "$dir/$_bubo_checked_file" 2>/dev/null || return 0
  _bubo_timeout; _bubo_share
  ( (
    v=$("\${_bubo_to[@]}" ssh ${LOOKUP_OPTIONS} \${_bubo_cm[@]+"\${_bubo_cm[@]}"} \${_bubo_opts[@]+"\${_bubo_opts[@]}"} "$_bubo_host" __complete "'--version'" 2>/dev/null </dev/null) || exit 0
    case $v in ''|*[!A-Za-z0-9.+-]*) exit 0 ;; esac
    printf '%s\n' "$v" > "$dir/$_bubo_digest_file.tmp" && mv -f "$dir/$_bubo_digest_file.tmp" "$dir/$_bubo_digest_file"
  ) & ) >/dev/null 2>&1
}

# $1 is a value list from the data: "@" asks the server, "a,b,c" is fixed.
_bubo_values() {
  local list v
  case $1 in
    ''|'=') ;;
    '@') _bubo_live ;;
    *) IFS=, read -r -a list <<< "$1"; for v in "\${list[@]}"; do _bubo_offer "$v"; done ;;
  esac
}

# Walk the words after the host through the data, as the server's
# __complete does, and collect what fits at the cursor in _bubo_out.
_bubo_candidates() {
  local path='' argpath='' command=0 positionals=0 awaiting=0 pending='' i=0 w flag n
  _bubo_out=()
  while [ "$i" -lt "\${#_bubo_rest[@]}" ]; do
    w=\${_bubo_rest[i]}; i=$((i + 1))
    if [ "$awaiting" = 1 ]; then awaiting=0; continue; fi
    flag=0
    case $w in
      --*) flag=1 ;;
      -?*) if [ "$command" = 1 ]; then _bubo_rows "$path" f; _bubo_index "$w" && flag=1; fi ;;
    esac
    if [ "$flag" = 1 ]; then
      if [ "$command" = 1 ]; then
        _bubo_rows "$path" f
        if _bubo_index "$w" && [ -n "\${_bubo_rv[_bubo_k]}" ]; then awaiting=1; pending=\${_bubo_rv[_bubo_k]}; fi
        # A flag that changes what the arguments are: from here on they are the ones listed under it.
        _bubo_rows "$path" w
        if _bubo_index "\${w%%=*}"; then argpath="$path \${w%%=*}"; fi
      fi
      continue
    fi
    if [ "$positionals" = 0 ]; then
      _bubo_rows "$path" c
      if _bubo_index "$w"; then path=\${path:+$path }$w; command=1; continue; fi
    fi
    [ "$command" = 1 ] || return 0
    positionals=$((positionals + 1))
  done

  if [ "$awaiting" = 1 ]; then _bubo_values "$pending"; return 0; fi
  case $_bubo_cur in
    -*)
      if [ "$command" = 1 ]; then
        _bubo_rows "$path" f
        for w in \${_bubo_rn[@]+"\${_bubo_rn[@]}"}; do _bubo_offer "$w"; done
      fi
      return 0 ;;
  esac
  if [ "$positionals" = 0 ]; then
    _bubo_rows "$path" c
    for w in \${_bubo_rn[@]+"\${_bubo_rn[@]}"}; do _bubo_offer "$w"; done
  fi
  if [ "$command" = 1 ]; then
    _bubo_rows "\${argpath:-$path}" a
    n=\${#_bubo_rn[@]}
    if [ "$positionals" -lt "$n" ]; then _bubo_values "\${_bubo_rv[positionals]}"
    elif [ "$n" -gt 0 ] && [ "\${_bubo_rs[n-1]}" = repeat ]; then _bubo_values "\${_bubo_rv[n-1]}"
    fi
  fi
}

_bubo_ssh() {
  local reply pre=''
  _bubo_split "\${COMP_LINE:0:COMP_POINT}"
  if ! _bubo_find_host; then
    _bubo_fallback "$@"
    return 0
  fi
  [ "$_bubo_compopt" = 1 ] && compopt +o default 2>/dev/null
  _bubo_candidates
  # Readline replaces only the part of the word after its last unquoted,
  # unescaped break character (":" and "=" among them, from COMP_WORDBREAKS):
  # drop what comes before it from each candidate. Not inside an open quote,
  # where readline does not break the word.
  if [ "$_bubo_open" = 0 ] && [ -n "$_bubo_brk" ]; then pre=\${_bubo_cur:0:_bubo_brk}; fi
  COMPREPLY=()
  for reply in \${_bubo_out[@]+"\${_bubo_out[@]}"}; do
    printf -v reply '%q' "\${reply#"$pre"}"
    COMPREPLY[\${#COMPREPLY[@]}]=$reply
  done
  return 0
}

# Every other host is answered by whatever completed ssh before this file
# was sourced. That is the person's own "complete -p ssh", read back and
# re-applied: local configuration, never text from the server or the data.
# _bubo_prev_fn is its -F function, _bubo_prev_act its other actions (for
# compgen), _bubo_prev_opts its -o options. Status 1 when there is none, or
# only this file's own.
_bubo_take_spec() {
  local spec n i w
  spec=$(complete -p ssh 2>/dev/null) || return 1
  _bubo_split "$spec"
  n=$((\${#_bubo_w[@]} - 1))
  local fn='' act=() opts=()
  i=1
  while [ "$i" -lt "$n" ]; do
    w=\${_bubo_w[i]}
    case $w in
      -o) i=$((i + 1)); opts[\${#opts[@]}]=-o; opts[\${#opts[@]}]=\${_bubo_w[i]} ;;
      -F) i=$((i + 1)); fn=\${_bubo_w[i]} ;;
      -A|-G|-W|-C|-X|-P|-S) act[\${#act[@]}]=$w; i=$((i + 1)); act[\${#act[@]}]=\${_bubo_w[i]} ;;
      -?) act[\${#act[@]}]=$w ;;
    esac
    i=$((i + 1))
  done
  [ "$fn" = _bubo_ssh ] && return 1
  _bubo_prev_fn=$fn
  _bubo_prev_act=(\${act[@]+"\${act[@]}"})
  _bubo_prev_opts=(\${opts[@]+"\${opts[@]}"})
  return 0
}

_bubo_register() {
  complete \${_bubo_prev_opts[@]+"\${_bubo_prev_opts[@]}"} -F _bubo_ssh ssh
}

# Not a Bubo line: answer as ssh was answered before. When nothing was there
# (bash-completion sourced after this file, say), ask its loader once for
# ssh's completion, keep that, and put this file's back in front of it.
_bubo_fallback() {
  local cur=\${COMP_WORDS[COMP_CWORD]} out line
  COMPREPLY=()
  if [ -z "$_bubo_prev_fn" ] && [ "\${#_bubo_prev_act[@]}" = 0 ] && [ "$_bubo_loaded" = 0 ]; then
    _bubo_loaded=1
    if type _comp_load >/dev/null 2>&1; then _comp_load ssh >/dev/null 2>&1
    elif type _completion_loader >/dev/null 2>&1; then _completion_loader ssh >/dev/null 2>&1
    fi
    _bubo_take_spec && _bubo_register
  fi
  if [ -n "$_bubo_prev_fn" ]; then "$_bubo_prev_fn" "$@"; fi
  if [ "\${#_bubo_prev_act[@]}" -gt 0 ]; then
    out=$(compgen "\${_bubo_prev_act[@]}" -- "$cur" 2>/dev/null)
    while IFS= read -r line; do
      [ -n "$line" ] && COMPREPLY[\${#COMPREPLY[@]}]=$line
    done <<< "$out"
  fi
  return 0
}

# A second source keeps what the first one found.
if _bubo_take_spec; then
  _bubo_loaded=0
elif [ -n "\${_bubo_loaded:-}" ]; then
  :
else
  _bubo_prev_fn=''; _bubo_prev_act=(); _bubo_prev_opts=(-o default); _bubo_loaded=0
fi
_bubo_compopt=0
type compopt >/dev/null 2>&1 && _bubo_compopt=1
_bubo_register

case $- in
  *i*)
    _bubo_seen=''
    _bubo_dir=\${XDG_CACHE_HOME:-$HOME/.cache}/bubo
    [ -r "$_bubo_dir/$_bubo_digest_file" ] && IFS= read -r _bubo_seen < "$_bubo_dir/$_bubo_digest_file"
    if [ -n "$_bubo_seen" ] && [ "$_bubo_seen" != "$_bubo_digest" ]; then
      printf '%s\n' "Bubo's commands have changed. Refresh completions: $_bubo_refresh" >&2
    fi
    unset _bubo_seen _bubo_dir ;;
esac
`;
}
