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

func TestCommandReadsStdin(t *testing.T) {
	cases := []struct {
		args []string
		want bool
	}{
		{nil, false},
		{[]string{"list"}, false},
		{[]string{"import"}, true}, // a bare import reads OPML from stdin
		{[]string{"import", "https://x.example/a.opml"}, false}, // import <url> fetches it: stdin would hang
		{[]string{"crosspoint"}, true},                          // no file: the EPUB comes on stdin
		{[]string{"crosspoint", "--host", "10.0.0.2"}, true},
		{[]string{"crosspoint", "--host=10.0.0.2"}, true},
		{[]string{"crosspoint", "today.epub"}, false},
		{[]string{"crosspoint", "--host", "10.0.0.2", "today.epub"}, false},
	}
	for _, c := range cases {
		if got := commandReadsStdin(c.args); got != c.want {
			t.Errorf("commandReadsStdin(%q) = %v, want %v", c.args, got, c.want)
		}
	}
}

func TestTerminalSize(t *testing.T) {
	if w, h := terminalSize(120, 40); w != 120 || h != 40 {
		t.Errorf("a real size is kept: got %dx%d", w, h)
	}
	for _, s := range [][2]int{{0, 0}, {0, 40}, {120, 0}} {
		if w, h := terminalSize(s[0], s[1]); w != 80 || h != 24 {
			t.Errorf("terminalSize(%d, %d) = %dx%d, want 80x24", s[0], s[1], w, h)
		}
	}
}
