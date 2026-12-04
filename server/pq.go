package main

import (
	"strings"

	"github.com/charmbracelet/ssh"
	gossh "golang.org/x/crypto/ssh"
)

// Post-quantum key exchange. A session whose keys were agreed with a classical
// exchange alone can be recorded today and read by whoever can break that
// exchange later. The server offers the hybrid ML-KEM exchange first, and every
// current OpenSSH (9.9 and later) takes it; BUBO_PQ says what happens to a
// client that does not:
//
//	require  it is refused, with a line saying what to update
//	warn     it is let in, and the server's log says so
//	off      nothing
//
// The refusal comes after the handshake rather than by leaving the classical
// exchanges out of it, so the reader gets that line and not their client's
// "no matching key exchange method found". Nothing of theirs has crossed the
// connection by then.

type pqMode int

const (
	pqOff pqMode = iota
	pqWarn
	pqRequire
)

const pqEnv = "BUBO_PQ"

const pqRefusal = "This server needs a post-quantum key exchange, which your SSH client did not offer. Update OpenSSH to 9.9 or later (ssh -V shows your version), then connect again."

// pqModeFrom reads BUBO_PQ; anything else is the default for this server.
func pqModeFrom(env string, byDefault pqMode) pqMode {
	switch strings.ToLower(strings.TrimSpace(env)) {
	case "require":
		return pqRequire
	case "warn":
		return pqWarn
	case "off":
		return pqOff
	}
	return byDefault
}

// postQuantumKex reports whether a negotiated key exchange is a post-quantum
// hybrid. Only the ML-KEM one is implemented by the SSH library today; the
// prefixes cover the others it may gain.
func postQuantumKex(kex string) bool {
	return kex == gossh.KeyExchangeMLKEM768X25519 || strings.HasPrefix(kex, "mlkem") || strings.HasPrefix(kex, "sntrup")
}

// sessionKex is the key exchange this session's connection agreed on, "" when
// it cannot be read (which counts as not post-quantum).
func sessionKex(s ssh.Session) string {
	v := s.Context().Value(ssh.ContextKeyConn)
	if sc, ok := v.(*gossh.ServerConn); ok {
		v = sc.Conn
	}
	if c, ok := v.(gossh.AlgorithmsConnMetadata); ok {
		return c.Algorithms().KeyExchange
	}
	return ""
}

// pqRefuses reports whether a session with this key exchange is turned away,
// and whether the log should note it.
func pqRefuses(mode pqMode, kex string) (refuse, note bool) {
	if mode == pqOff || postQuantumKex(kex) {
		return false, false
	}
	return mode == pqRequire, true
}
