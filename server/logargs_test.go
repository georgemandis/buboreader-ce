package main

import (
	"os"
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
