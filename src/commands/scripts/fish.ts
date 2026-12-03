import { template, fishQuote, cacheFiles, LOOKUP_OPTIONS, SHARE_MASTER, SHARE_PERSIST, SOCKET_MAX, SOCKET_CHARS, WATCHDOG, type ScriptInput } from "./common";
import { commandDigest } from "../script-data";

// The fish completion script, for ~/.config/fish/conf.d/ (not
// completions/ssh.fish, which would hide fish's own ssh completion).
//
// The data block is one single-quoted fish string, in which only \\ and \'
// mean anything. Every value from it or from the server stays a list
// element: never eval'd, never re-split, never globbed.

/** Run by sh in the background: ask the server its command digest, keep it if it looks like one. Its arguments: the file, then the command. */
const DIGEST_CHECK = `f=$1; shift; v=$("$@" 2>/dev/null </dev/null) || exit 0; case $v in ''|*[!A-Za-z0-9.+-]*) exit 0;; esac; printf '%s\\n' "$v" > "$f.tmp" && mv -f "$f.tmp" "$f"`;

export function fishScript(i: ScriptInput): string {
  const cache = cacheFiles(i.connect);
  const digest = commandDigest(i.data);
  return template`# Bubo Reader: Tab completion for ssh, commands ${digest}.
# Refresh: ${i.installLine.replace(/\n/g, " ")}

set -g __bubo_hosts ${i.connect.hosts.map(fishQuote).join(" ")}
set -g __bubo_port ${fishQuote(i.connect.port ?? "")}
set -g __bubo_digest ${fishQuote(digest)}
set -g __bubo_refresh ${fishQuote(i.installLine)}
set -g __bubo_digest_file ${fishQuote(cache.digest)}
set -g __bubo_checked_file ${fishQuote(cache.checked)}
set -g __bubo_data ${fishQuote(i.data)}

# Is this a Bubo command line, with the cursor past the host? Sets
# __bubo_opts (the typed ssh options a lookup may reuse: -p -i -l -o -F -J
# with their arguments, -4 -6; nothing else), __bubo_host (as typed),
# __bubo_rest (the words after the host) and __bubo_cur.
function __bubo_is_bubo
    set -l w (commandline -opc)
    set -g __bubo_cur (commandline -ct | string unescape)
    set -g __bubo_opts
    set -g __bubo_rest
    set -l port ''
    set -l n (count $w)
    set -l i 2
    while test $i -le $n
        set -l word $w[$i]
        if test "$word" = --
            set i (math $i + 1)
            break
        end
        if not string match -qr '^-.' -- $word
            break
        end
        set -l j 2
        set -l len (string length -- $word)
        while test $j -le $len
            set -l c (string sub -s $j -l 1 -- $word)
            contains -- $c 4 6; and set -a __bubo_opts -$c
            if contains -- $c B b c D E e F I i J L l m O o p Q R S W w
                set -l value (string sub -s (math $j + 1) -- $word)
                if test -z "$value"
                    set i (math $i + 1)
                    test $i -le $n; or return 1
                    set value $w[$i]
                end
                test "$c" = p; and set port $value
                contains -- $c p i l o F J; and set -a __bubo_opts -$c $value
                break
            end
            set j (math $j + 1)
        end
        set i (math $i + 1)
    end
    test $i -le $n; or return 1
    set -g __bubo_host $w[$i]
    set -l bare (string replace -r '^.*@' '' -- $__bubo_host)
    for k in (seq (count $__bubo_hosts))
        if test "$bare" = "$__bubo_hosts[$k]"
            if test $k -ne 1; or test -z "$__bubo_port"; or test "$port" = "$__bubo_port"
                test $i -lt $n; and set -g __bubo_rest $w[(math $i + 1)..-1]
                return 0
            end
        end
    end
    return 1
end

# The data rows under path $argv[1] of kind $argv[2] (and named $argv[3],
# when given), as "name<tab>values<tab>last" lines.
function __bubo_rows
    for line in (string split \n -- $__bubo_data)
        set -l f (string split \t -- $line)
        if test "$f[1]" = "$argv[1]"; and test "$f[2]" = "$argv[2]"
            if not set -q argv[3]; or test "$f[3]" = "$argv[3]"
                printf '%s\t%s\t%s\n' $f[3] $f[4] $f[5]
            end
        end
    end
end

function __bubo_cache_dir
    if test -n "$XDG_CACHE_HOME"
        printf '%s\n' $XDG_CACHE_HOME/bubo
    else
        printf '%s\n' $HOME/.cache/bubo
    end
end

# What runs ssh: under a 3-second limit, from timeout, gtimeout or a watchdog in sh.
function __bubo_timeout
    if command -s timeout >/dev/null
        printf '%s\n' timeout 3
    else if command -s gtimeout >/dev/null
        printf '%s\n' gtimeout 3
    else
        printf '%s\n' sh -c ${fishQuote(WATCHDOG)} sh
    end
end

# The options that share one connection among lookups with the same host and
# options, one per line: none unless ~/.ssh is there and the socket's path is
# short and plain enough for ssh to create it.
function __bubo_share
    test -n "$HOME"; and test -d "$HOME/.ssh"; or return 0
    command -q cksum; or return 0
    set -l key (printf '%s ' $__bubo_host $__bubo_opts | command cksum 2>/dev/null | string match -r '^[0-9]+')
    test -n "$key"; or return 0
    set -l sock "$HOME/.ssh/bubo-$key"
    test (string length -- $sock) -le ${SOCKET_MAX}; or return 0
    string match -qr ${fishQuote(`^[${SOCKET_CHARS}]+$`)} -- $sock; or return 0
    printf '%s\n' ${SHARE_MASTER} -o "ControlPath=$sock" ${SHARE_PERSIST}
end

# Ask the server for the values at the cursor.
function __bubo_live
    set -l args
    for word in $__bubo_rest =$__bubo_cur
        set -a args "'"(string replace -a "'" "'\\''" -- $word)"'"
    end
    set -l to (__bubo_timeout)
    set -l cm (__bubo_share)
    set -l out ($to ssh ${LOOKUP_OPTIONS} $cm $__bubo_opts $__bubo_host __complete $args 2>/dev/null </dev/null)
    or return 0
    test -n "$out"; or return 0
    for line in $out
        test -n "$line"; or continue
        set -l f (string split -m 1 \t -- $line)
        if test -n "$f[2]"
            printf '%s\t%s\n' $f[1] $f[2]
        else
            printf '%s\n' $f[1]
        end
    end
    __bubo_check_digest
end

# At most once a day, after a lookup that worked: ask the server the digest of
# the commands this key can see, in the background, for the hint printed when this file is next sourced.
function __bubo_check_digest
    set -l dir (__bubo_cache_dir)
    set -l today (date +%Y-%m-%d 2>/dev/null); or return 0
    set -l last ''
    test -r $dir/$__bubo_checked_file; and read last < $dir/$__bubo_checked_file
    test "$last" = "$today"; and return 0
    mkdir -p $dir 2>/dev/null; or return 0
    printf '%s\n' $today > $dir/$__bubo_checked_file 2>/dev/null; or return 0
    set -l to (__bubo_timeout)
    set -l cm (__bubo_share)
    command sh -c ${fishQuote(DIGEST_CHECK)} sh $dir/$__bubo_digest_file $to ssh ${LOOKUP_OPTIONS} $cm $__bubo_opts $__bubo_host __complete "'--version'" >/dev/null 2>&1 </dev/null &
    disown 2>/dev/null
end

# $argv[1] is a value list from the data: "@" asks the server, "a,b,c" is fixed.
function __bubo_values
    switch $argv[1]
        case '' '='
        case '@'
            __bubo_live
        case '*'
            string split , -- $argv[1]
    end
end

# Walk the words after the host through the data, as the server's
# __complete does, and print what fits at the cursor.
function __bubo_candidates
    set -l path ''
    set -l argpath ''
    set -l command 0
    set -l positionals 0
    set -l awaiting 0
    set -l pending ''
    for word in $__bubo_rest
        if test $awaiting = 1
            set awaiting 0
            continue
        end
        set -l row
        if test $command = 1; and string match -qr '^-.' -- $word
            set row (__bubo_rows $path f $word)
        end
        if string match -q -- '--*' $word; or test -n "$row"
            if test -n "$row"
                set -l v (string split \t -- $row[1])
                if test -n "$v[2]"
                    set awaiting 1
                    set pending $v[2]
                end
            end
            # A flag that changes what the arguments are: from here on they are the ones listed under it.
            if test $command = 1
                set -l name (string replace -r '=.*' '' -- $word)
                set -l changes (__bubo_rows $path w $name)
                set -q changes[1]; and set argpath "$path $name"
            end
            continue
        end
        if test $positionals = 0
            set -l found (__bubo_rows $path c $word)
            if set -q found[1]
                if test -z "$path"
                    set path $word
                else
                    set path "$path $word"
                end
                set command 1
                continue
            end
        end
        test $command = 1; or return 0
        set positionals (math $positionals + 1)
    end

    if test $awaiting = 1
        __bubo_values $pending
        return 0
    end
    if string match -q -- '-*' $__bubo_cur
        if test $command = 1
            for row in (__bubo_rows $path f)
                set -l v (string split \t -- $row)
                printf '%s\t%s\n' $v[1] $v[3]
            end
        end
        return 0
    end
    if test $positionals = 0
        for row in (__bubo_rows $path c)
            set -l v (string split \t -- $row)
            printf '%s\t%s\n' $v[1] $v[3]
        end
    end
    if test $command = 1
        set -l args
        if test -n "$argpath"
            set args (__bubo_rows $argpath a)
        else
            set args (__bubo_rows $path a)
        end
        set -l n (count $args)
        if test $positionals -lt $n
            set -l v (string split \t -- $args[(math $positionals + 1)])
            __bubo_values $v[2]
        else if test $n -gt 0
            set -l v (string split \t -- $args[$n])
            test "$v[3]" = repeat; and __bubo_values $v[2]
        end
    end
end

# After a Bubo host only Bubo's candidates make sense, so fish's own ssh
# completions (hosts, local commands, ssh's options) step aside there. They are
# loaded now, as the first Tab on ssh would load them, read back, and added
# again with one more condition. Those lines are fish's own, or the person's
# own ssh completions: local configuration, never text from the server or the
# data. A second source leaves the ones already guarded as they are.
# Only in an interactive fish (a script never presses Tab), and only from fish
# 3.6: an older fish keeps one condition per line and prints lines it cannot
# read back, so there fish's own suggestions appear alongside Bubo's.
# Asked once for each of fish's lines on every Tab: the answer is kept for the
# command line and cursor it was worked out for.
function __bubo_not_bubo
    set -l key (commandline -p | string collect; commandline -cp | string collect)
    if test "$key" != "$__bubo_key"
        set -g __bubo_key $key
        set -g __bubo_other 1
        __bubo_is_bubo; and set __bubo_other 0
    end
    test $__bubo_other = 1
end
# True from fish 3.6 on, whatever follows the version's first two numbers (3.7.0-123-gabc, 4.0b1).
# $argv[1]: the version, this fish's own when not given.
function __bubo_fish_steps_aside
    set -l raw $argv[1]
    set -q raw[1]; or set raw $version
    set -q raw[1]; or set raw $FISH_VERSION
    set -l v (string match -r -- '^[0-9]+\.[0-9]+' $raw | string split .)
    set -q v[2]; or return 1
    test $v[1] -gt 3; and return 0
    test $v[1] -eq 3; and test $v[2] -ge 6
end
if status is-interactive; and __bubo_fish_steps_aside
    complete -C 'ssh -p ' >/dev/null 2>&1
    set -l __bubo_specs (complete -c ssh)
    if set -q __bubo_specs[1]
        complete -e -c ssh
        for spec in $__bubo_specs
            if string match -q -- '*__bubo_candidates*' $spec
                continue
            else if string match -q -- '*__bubo_not_bubo*' $spec
                eval $spec
            else
                eval $spec -n __bubo_not_bubo
            end
        end
    end
    set -e __bubo_specs
end
complete -c ssh -n __bubo_is_bubo -f -k -a '(__bubo_candidates)'

if status is-interactive
    set -l dir (__bubo_cache_dir)
    set -l seen ''
    test -r $dir/$__bubo_digest_file; and read seen < $dir/$__bubo_digest_file
    if test -n "$seen"; and test "$seen" != "$__bubo_digest"
        printf '%s\n' "Bubo's commands have changed. Refresh completions: $__bubo_refresh" >&2
    end
end
`;
}
