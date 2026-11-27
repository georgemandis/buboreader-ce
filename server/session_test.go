package main

import (
	"reflect"
	"testing"
)

func TestCliCommandAllowed(t *testing.T) {
	for _, c := range []struct {
		args []string
		ok   bool
	}{
		{nil, true},
		{[]string{"list"}, true},
		{[]string{"--user-id=someone-else", "list"}, false},
		{[]string{"-x"}, false},
	} {
		if ok, _ := cliCommandAllowed(c.args); ok != c.ok {
			t.Fatalf("%v: got %v", c.args, ok)
		}
	}
}

func TestBuildCliArgs(t *testing.T) {
	got := buildCliArgs("fp", "/data/bubo.db", []string{"add", "--db=/etc/x", "https://x"})
	want := []string{"--user-id=fp", "--db=/data/bubo.db", "--", "add", "--db=/etc/x", "https://x"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}

func TestChildEnvStripsHostKey(t *testing.T) {
	got := childEnv([]string{"PATH=/bin", "BUBO_HOST_KEY=-----BEGIN", "BUBO_DB_PATH=x"})
	want := []string{"PATH=/bin", "BUBO_DB_PATH=x"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
}

func TestHostKeyOptionSource(t *testing.T) {
	if _, src := hostKeyOption(""); src != "file .ssh/id_ed25519" {
		t.Fatalf("got %q", src)
	}
	if _, src := hostKeyOption("-----BEGIN OPENSSH PRIVATE KEY-----\nx\n-----END OPENSSH PRIVATE KEY-----\n"); src != "BUBO_HOST_KEY" {
		t.Fatalf("got %q", src)
	}
}
