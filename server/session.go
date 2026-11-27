package main

import (
	"strings"

	"github.com/charmbracelet/ssh"
	"github.com/charmbracelet/wish"
)

// What the SSH server hands the Bun binary, and which commands SSH may run.

// cliCommandAllowed gates subcommands arriving over SSH. A leading flag is
// never a command: the binary must only ever see the flags the server sets.
func cliCommandAllowed(cmdArgs []string) (bool, string) {
	if len(cmdArgs) > 0 && strings.HasPrefix(cmdArgs[0], "-") {
		return false, "Unknown command."
	}
	return true, ""
}

// buildCliArgs assembles the binary's argv for CLI mode. The "--" separator
// makes everything the SSH client typed a positional: the Bun side stops
// parsing global flags there, so a client can never set --user-id or --db
// for itself.
func buildCliArgs(userId, db string, cmdArgs []string) []string {
	return append([]string{"--user-id=" + userId, "--db=" + db, "--"}, cmdArgs...)
}

// childEnv is the environment a Bun child gets. The host key belongs to the
// server alone: no child carries it.
func childEnv(base []string) []string {
	out := make([]string, 0, len(base))
	for _, kv := range base {
		if strings.HasPrefix(kv, "BUBO_HOST_KEY=") {
			continue
		}
		out = append(out, kv)
	}
	return out
}

// hostKeyOption loads the SSH host key from BUBO_HOST_KEY (a PEM, so a lost
// volume never changes the server's identity) when it is set, and from the
// file otherwise (created on first start). The second value names the
// source for the startup log.
func hostKeyOption(pem string) (ssh.Option, string) {
	if strings.TrimSpace(pem) != "" {
		return wish.WithHostKeyPEM([]byte(pem)), "BUBO_HOST_KEY"
	}
	return wish.WithHostKeyPath(".ssh/id_ed25519"), "file .ssh/id_ed25519"
}
