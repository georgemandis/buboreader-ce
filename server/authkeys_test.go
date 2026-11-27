package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"

	gossh "golang.org/x/crypto/ssh"
)

func newKey(t *testing.T) gossh.PublicKey {
	t.Helper()
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pk, err := gossh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return pk
}

func authLine(pk gossh.PublicKey, comment string) string {
	line := string(gossh.MarshalAuthorizedKey(pk))
	return line[:len(line)-1] + " " + comment + "\n"
}

func TestParseAuthorizedKeysSkipsCommentsBlanksAndJunk(t *testing.T) {
	a, b := newKey(t), newKey(t)
	data := "# my laptop\n" + authLine(a, "laptop") + "\n   \nnot a key at all\n" + authLine(b, "desktop")
	keys, bad := parseAuthorizedKeys([]byte(data))
	if len(keys) != 2 || !keys[gossh.FingerprintSHA256(a)] || !keys[gossh.FingerprintSHA256(b)] {
		t.Fatalf("keys = %v", keys)
	}
	if bad != 1 {
		t.Fatalf("bad = %d, want 1", bad)
	}
}

func TestKeyAllowed(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "authorized_keys")
	listed, other := newKey(t), newKey(t)

	if keyAllowed(path, false, listed) {
		t.Fatal("a missing file must let nobody in")
	}
	if err := os.WriteFile(path, []byte(authLine(listed, "me")), 0o600); err != nil {
		t.Fatal(err)
	}
	if !keyAllowed(path, false, listed) {
		t.Fatal("a listed key must get in")
	}
	if keyAllowed(path, false, other) {
		t.Fatal("an unlisted key must be refused")
	}
	if keyAllowed(path, false, nil) {
		t.Fatal("no key must be refused")
	}
	// The file is read on every connection: an edit applies at once.
	if err := os.WriteFile(path, []byte(authLine(other, "friend")), 0o600); err != nil {
		t.Fatal(err)
	}
	if keyAllowed(path, false, listed) || !keyAllowed(path, false, other) {
		t.Fatal("an edited file must apply without a restart")
	}
	if !keyAllowed(filepath.Join(dir, "missing"), true, newKey(t)) {
		t.Fatal("BUBO_ALLOW_ANY_KEY lets any key in")
	}
}

func TestAllowAnyKeyEnv(t *testing.T) {
	for v, want := range map[string]bool{"": false, "0": false, "1": true, "true": true, " TRUE ": true, "yes": false} {
		t.Setenv("BUBO_ALLOW_ANY_KEY", v)
		if got := allowAnyKey(); got != want {
			t.Fatalf("%q: got %v, want %v", v, got, want)
		}
	}
}
