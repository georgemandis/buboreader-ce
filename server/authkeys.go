package main

import (
	"bufio"
	"bytes"
	"os"
	"strings"

	"github.com/charmbracelet/log"
	"github.com/charmbracelet/ssh"
	gossh "golang.org/x/crypto/ssh"
)

// Who may connect. The server reads an authorized_keys file (the same
// format OpenSSH uses: one public key per line, # comments) and lets in only
// the keys listed there. Each key is its own reader with its own feeds.
//
// The file is read again on every connection, so adding or removing a line
// takes effect at once, with no restart. A missing or empty file lets nobody
// in. BUBO_ALLOW_ANY_KEY=1 turns the check off and lets in any key, for a
// server you want open to everyone.

func authorizedKeysPath() string {
	return getEnvOrDefault("BUBO_AUTHORIZED_KEYS", ".ssh/authorized_keys")
}

func allowAnyKey() bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv("BUBO_ALLOW_ANY_KEY")))
	return v == "1" || v == "true"
}

// parseAuthorizedKeys returns the SHA256 fingerprints of every key in data.
// Lines that do not parse are skipped and counted.
func parseAuthorizedKeys(data []byte) (map[string]bool, int) {
	keys := map[string]bool{}
	bad := 0
	sc := bufio.NewScanner(bytes.NewReader(data))
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		pk, _, _, _, err := gossh.ParseAuthorizedKey([]byte(line))
		if err != nil {
			bad++
			continue
		}
		keys[gossh.FingerprintSHA256(pk)] = true
	}
	return keys, bad
}

// loadAuthorizedKeys reads the file; a missing file is an empty set.
func loadAuthorizedKeys(path string) (map[string]bool, int, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]bool{}, 0, nil
		}
		return nil, 0, err
	}
	keys, bad := parseAuthorizedKeys(data)
	return keys, bad, nil
}

// keyAllowed is the public-key handler's decision for one key.
func keyAllowed(path string, anyKey bool, key ssh.PublicKey) bool {
	if anyKey {
		return true
	}
	if key == nil {
		return false
	}
	keys, _, err := loadAuthorizedKeys(path)
	if err != nil {
		log.Error("could not read the authorized keys file; refusing", "path", path, "error", err)
		return false
	}
	fp := gossh.FingerprintSHA256(key)
	if !keys[fp] {
		log.Info("key refused: not in the authorized keys file", "fingerprint", fp)
		return false
	}
	return true
}

// logAuthorizedKeys says at startup who will be let in, so a missing file is
// noticed before anyone tries to connect.
func logAuthorizedKeys(path string, anyKey bool) {
	if anyKey {
		log.Warn("BUBO_ALLOW_ANY_KEY is on: any SSH key may connect and gets its own reader")
		return
	}
	keys, bad, err := loadAuthorizedKeys(path)
	switch {
	case err != nil:
		log.Error("could not read the authorized keys file", "path", path, "error", err)
	case len(keys) == 0:
		log.Warn("no keys are authorized yet, so nobody can connect. Add public keys to the file, one per line", "path", path)
	default:
		log.Info("authorized keys loaded", "path", path, "keys", len(keys))
	}
	if bad > 0 {
		log.Warn("some lines in the authorized keys file are not public keys and were skipped", "path", path, "lines", bad)
	}
}
