package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"testing"

	"github.com/charmbracelet/ssh"
	gossh "golang.org/x/crypto/ssh"
)

func TestPqModeFrom(t *testing.T) {
	for env, want := range map[string]pqMode{"require": pqRequire, " Warn ": pqWarn, "off": pqOff, "": pqWarn, "nonsense": pqWarn} {
		if got := pqModeFrom(env, pqWarn); got != want {
			t.Errorf("%q: got %v, want %v", env, got, want)
		}
	}
	if pqModeFrom("", pqRequire) != pqRequire {
		t.Error("an unset BUBO_PQ is the server's default")
	}
}

func TestPqRefuses(t *testing.T) {
	cases := []struct {
		mode         pqMode
		kex          string
		refuse, note bool
	}{
		{pqRequire, "mlkem768x25519-sha256", false, false},
		{pqRequire, "curve25519-sha256", true, true},
		{pqRequire, "", true, true}, // unreadable counts as not post-quantum
		{pqWarn, "curve25519-sha256", false, true},
		{pqWarn, "mlkem768x25519-sha256", false, false},
		{pqOff, "curve25519-sha256", false, false},
		{pqRequire, "sntrup761x25519-sha512", false, false},
	}
	for _, c := range cases {
		refuse, note := pqRefuses(c.mode, c.kex)
		if refuse != c.refuse || note != c.note {
			t.Errorf("mode %v kex %q: got (%v, %v), want (%v, %v)", c.mode, c.kex, refuse, note, c.refuse, c.note)
		}
	}
}

// A real handshake each way: the server reads back what was agreed.
func TestSessionKexReadsTheNegotiatedExchange(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := &ssh.Server{Handler: func(s ssh.Session) { io.WriteString(s, sessionKex(s)); s.Exit(0) }}
	go srv.Serve(ln)
	defer srv.Close()

	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	signer, _ := gossh.NewSignerFromKey(priv)
	ask := func(kex []string) string {
		cfg := &gossh.ClientConfig{User: "t", Auth: []gossh.AuthMethod{gossh.PublicKeys(signer)}, HostKeyCallback: gossh.InsecureIgnoreHostKey()}
		cfg.KeyExchanges = kex
		c, err := gossh.Dial("tcp", ln.Addr().String(), cfg)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		sess, err := c.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		out, _ := sess.Output("x")
		return string(out)
	}
	if got := ask(nil); got != gossh.KeyExchangeMLKEM768X25519 {
		t.Errorf("a current client: got %q, want the ML-KEM hybrid", got)
	}
	if got := ask([]string{gossh.KeyExchangeCurve25519}); got != gossh.KeyExchangeCurve25519 {
		t.Errorf("a client offering only curve25519: got %q", got)
	}
	if postQuantumKex(ask([]string{gossh.KeyExchangeCurve25519})) {
		t.Error("curve25519 is not post-quantum")
	}
}
