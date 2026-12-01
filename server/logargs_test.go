package main

import (
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// Arguments typed over SSH (feed URLs, search terms) never reach the server
// log; only the command word is logged.
func TestLoggedCommand(t *testing.T) {
	if got := loggedCommand([]string{"search", "something private"}); got != "search" {
		t.Fatalf("got %q", got)
	}
	if got := loggedCommand(nil); got != "" {
		t.Fatalf("empty: got %q", got)
	}
}

func TestMainNeverLogsFullArguments(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), `"args", cmdArgs`) {
		t.Fatal("main.go logs a CLI command's full arguments; use loggedCommand(cmdArgs)")
	}
}

// Since a reader's typo exits 1 (a refusal on stderr), exit 1 is a refusal,
// logged at Info; anything else that goes wrong is still an error.
func TestChildExit(t *testing.T) {
	run := func(script string) error { return exec.Command("sh", "-c", script).Run() }
	for _, c := range []struct {
		name    string
		err     error
		code    int
		refused bool
	}{
		{"success", nil, 0, false},
		{"exit 1", run("exit 1"), 1, true},
		{"exit 2", run("exit 2"), 2, false},
		{"killed", run("kill -9 $$"), -1, false},
		{"not an exit", errors.New("broken pipe"), 1, false},
	} {
		code, refused := childExit(c.err)
		if code != c.code || refused != c.refused {
			t.Errorf("%s: childExit = %d, %v; want %d, %v", c.name, code, refused, c.code, c.refused)
		}
	}
}
