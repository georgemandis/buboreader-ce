package main

import (
	"bytes"
	"io"
	"reflect"
	"strings"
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

// refusedSession records what a refusal wrote, where, and how it ended the session.
type refusedSession struct {
	out    strings.Builder
	err    bytes.Buffer
	exited []int
}

func (r *refusedSession) Write(p []byte) (int, error) { return r.out.Write(p) }
func (r *refusedSession) Stderr() io.ReadWriter       { return &r.err }
func (r *refusedSession) Exit(code int) error         { r.exited = append(r.exited, code); return nil }

func TestRefuseIsSilentForATabPress(t *testing.T) {
	// A full or draining server, or a session without a key: a Tab press gets
	// no line at all (it would become a completion candidate) and exits 0.
	r := &refusedSession{}
	refuse(r, []string{"__complete", "posts", "--feed", "="}, "Bubo is full right now. Please try again in a few minutes.")
	if r.out.String() != "" || r.err.String() != "" {
		t.Errorf("a Tab press was answered with %q / %q", r.out.String(), r.err.String())
	}
	if len(r.exited) != 1 || r.exited[0] != 0 {
		t.Errorf("a Tab press exited with %v, want [0]", r.exited)
	}
}

func TestRefuseSendsACommandsRefusalToStderr(t *testing.T) {
	// `ssh host completions install | sh` must never feed a refusal to sh.
	for _, args := range [][]string{{"posts"}, {"completions", "install"}, {"--db", "__complete"}} {
		r := &refusedSession{}
		refuse(r, args, "Bubo is full right now. Please try again in a few minutes.")
		if r.out.String() != "" {
			t.Errorf("refuse(%v) wrote %q on stdout", args, r.out.String())
		}
		if r.err.String() != "Bubo is full right now. Please try again in a few minutes.\n" {
			t.Errorf("refuse(%v) wrote %q on stderr", args, r.err.String())
		}
		if len(r.exited) != 1 || r.exited[0] != 1 {
			t.Errorf("refuse(%v) exited %v, want [1]", args, r.exited)
		}
	}
}

func TestRefuseAnswersAnInteractiveSessionAsBefore(t *testing.T) {
	r := &refusedSession{}
	refuse(r, nil, "Bubo is full right now. Please try again in a few minutes.")
	if r.out.String() != "Bubo is full right now. Please try again in a few minutes.\n" || r.err.String() != "" {
		t.Errorf("an interactive session got %q / %q", r.out.String(), r.err.String())
	}
	if len(r.exited) != 0 {
		t.Errorf("an interactive session exited %v; it used to end on its own", r.exited)
	}
}
