package main

import (
	"os"
	"path/filepath"
)

// A Tab press (the hidden __complete command) starts a process, and starting
// it is nearly all a lookup costs. bubo-complete loads far less code and
// answers only that command; the server uses it when it is there and the main
// binary, which answers identically, when it is not.

// completeBinaryFor picks the binary for a Tab press: the one named in
// BUBO_COMPLETE_BINARY, else `bubo-complete` beside the main binary, else the
// main binary itself. A path that does not exist is never returned.
func completeBinaryFor(explicit, tui string, exists func(string) bool) string {
	if explicit != "" {
		if exists(explicit) {
			return explicit
		}
		return tui
	}
	if sibling := filepath.Join(filepath.Dir(tui), "bubo-complete"); exists(sibling) {
		return sibling
	}
	return tui
}

// fileExists is true for a file that is there and can be run.
func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
}

var completeBinary = completeBinaryFor(os.Getenv("BUBO_COMPLETE_BINARY"), tuiBinary, fileExists)

// binaryFor is the binary that answers a command arriving over SSH.
func binaryFor(cmdArgs []string) string {
	if isCompletion(cmdArgs) {
		return completeBinary
	}
	return tuiBinary
}
