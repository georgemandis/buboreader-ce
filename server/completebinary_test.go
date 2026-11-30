package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCompleteBinaryFor(t *testing.T) {
	have := func(paths ...string) func(string) bool {
		return func(p string) bool {
			for _, x := range paths {
				if x == p {
					return true
				}
			}
			return false
		}
	}
	cases := []struct {
		name, explicit, tui string
		exists              func(string) bool
		want                string
	}{
		{"the one beside the main binary", "", "/usr/local/bin/bubo", have("/usr/local/bin/bubo-complete"), "/usr/local/bin/bubo-complete"},
		{"none built: the main binary answers", "", "/usr/local/bin/bubo", have(), "/usr/local/bin/bubo"},
		{"named in the environment", "/opt/bc", "/usr/local/bin/bubo", have("/opt/bc", "/usr/local/bin/bubo-complete"), "/opt/bc"},
		{"named but missing: the main binary, never a path that is not there", "/opt/bc", "/usr/local/bin/bubo", have("/usr/local/bin/bubo-complete"), "/usr/local/bin/bubo"},
		{"a relative main binary", "", "../src/bubo", have("../src/bubo-complete"), "../src/bubo-complete"},
	}
	for _, c := range cases {
		if got := completeBinaryFor(c.explicit, c.tui, c.exists); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestBinaryFor(t *testing.T) {
	oldC, oldT := completeBinary, tuiBinary
	defer func() { completeBinary, tuiBinary = oldC, oldT }()
	completeBinary, tuiBinary = "/x/bubo-complete", "/x/bubo"
	if got := binaryFor([]string{"__complete", "posts", "="}); got != "/x/bubo-complete" {
		t.Errorf("a Tab press: got %q", got)
	}
	for _, args := range [][]string{{"posts"}, {}, {"--db", "__complete"}} {
		if got := binaryFor(args); got != "/x/bubo" {
			t.Errorf("%v: got %q, want the main binary", args, got)
		}
	}
}

func TestFileExistsWantsSomethingRunnable(t *testing.T) {
	dir := t.TempDir()
	run, plain := filepath.Join(dir, "run"), filepath.Join(dir, "plain")
	if err := os.WriteFile(run, []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(plain, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !fileExists(run) {
		t.Error("a runnable file was not found")
	}
	for _, p := range []string{plain, dir, filepath.Join(dir, "missing")} {
		if fileExists(p) {
			t.Errorf("%s counted as a binary to run", p)
		}
	}
}
