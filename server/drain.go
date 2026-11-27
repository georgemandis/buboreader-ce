package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// A drain warns every live interactive session that the server is about to
// restart (a deploy), refuses new ones, and lets each TUI save its reader's
// place and exit cleanly at the deadline. The request travels through a
// small file next to the database so the TUI children can read it too:
//
//	<data dir>/drain.json   {"version":"0.17.0","deadline":"<RFC3339>"}
//
// `bubo-server drain` writes it and sends SIGUSR1 to the running server
// (pid from <data dir>/bubo-server.pid); `bubo-server undrain` removes it and
// sends SIGUSR2. The server forwards both signals to its children.

const (
	drainFileName = "drain.json"
	pidFileName   = "bubo-server.pid"
)

type drainRequest struct {
	Version  string    `json:"version"`
	Deadline time.Time `json:"deadline"`
}

func drainFilePath(dir string) string { return filepath.Join(dir, drainFileName) }

// writeDrainFile records a drain whose deadline is `seconds` from `now`.
func writeDrainFile(dir, version string, seconds int, now time.Time) (drainRequest, error) {
	req := drainRequest{Version: version, Deadline: now.Add(time.Duration(seconds) * time.Second).UTC()}
	b, err := json.Marshal(req)
	if err != nil {
		return req, err
	}
	return req, os.WriteFile(drainFilePath(dir), append(b, '\n'), 0o644)
}

func readDrainFile(dir string) (drainRequest, error) {
	var req drainRequest
	b, err := os.ReadFile(drainFilePath(dir))
	if err != nil {
		return req, err
	}
	if err := json.Unmarshal(b, &req); err != nil {
		return req, err
	}
	return req, nil
}

// removeDrainFile deletes the request; an absent file is not an error.
func removeDrainFile(dir string) error {
	err := os.Remove(drainFilePath(dir))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func writePidFile(dir string, pid int) error {
	return os.WriteFile(filepath.Join(dir, pidFileName), []byte(strconv.Itoa(pid)+"\n"), 0o644)
}

func readPidFile(dir string) (int, error) {
	b, err := os.ReadFile(filepath.Join(dir, pidFileName))
	if err != nil {
		return 0, err
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil || pid <= 0 {
		return 0, fmt.Errorf("bad pid file: %q", strings.TrimSpace(string(b)))
	}
	return pid, nil
}

func removePidFile(dir string) { os.Remove(filepath.Join(dir, pidFileName)) }

// drainRefusal is the one line a reader gets when connecting during a drain.
func drainRefusal(version string) string {
	if version == "" {
		return "Bubo is updating. Please reconnect in a minute."
	}
	return fmt.Sprintf("Bubo is updating to %s. Please reconnect in a minute.", version)
}

// drainer is the server's draining state: the current request, if any, and
// the timer that kills interactive children still alive 5 s past the deadline.
type drainer struct {
	mu       sync.Mutex
	req      *drainRequest
	timer    *time.Timer
	signal   func(pid int, sig syscall.Signal) error
	children func() []int
	kill     func(pid int)
}

const drainGrace = 5 * time.Second

func newDrainer(signal func(int, syscall.Signal) error, children func() []int, kill func(int)) *drainer {
	return &drainer{signal: signal, children: children, kill: kill}
}

// begin stores the request (replacing an earlier one and its timer), tells
// every interactive child with SIGUSR1, and arms the straggler timer. A child
// always gets at least the grace period after the signal, even when the
// deadline is already past, so it can leave the alternate screen cleanly.
func (d *drainer) begin(req drainRequest, now time.Time) {
	d.mu.Lock()
	if d.timer != nil {
		d.timer.Stop()
	}
	r := req
	d.req = &r
	d.mu.Unlock()
	for _, pid := range d.children() {
		d.signal(pid, syscall.SIGUSR1)
	}
	wait := req.Deadline.Sub(now) + drainGrace
	if wait < drainGrace {
		wait = drainGrace
	}
	d.mu.Lock()
	d.timer = time.AfterFunc(wait, func() {
		d.mu.Lock()
		still := d.req != nil
		d.mu.Unlock()
		if !still {
			return
		}
		for _, pid := range d.children() {
			d.kill(pid)
		}
	})
	d.mu.Unlock()
}

// cancel clears the request, disarms the timer and tells the children with SIGUSR2.
func (d *drainer) cancel() {
	d.mu.Lock()
	d.req = nil
	if d.timer != nil {
		d.timer.Stop()
		d.timer = nil
	}
	d.mu.Unlock()
	for _, pid := range d.children() {
		d.signal(pid, syscall.SIGUSR2)
	}
}

func (d *drainer) active() (drainRequest, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.req == nil {
		return drainRequest{}, false
	}
	return *d.req, true
}

// runDrainCommand implements `bubo-server drain [--version v] [--seconds n]`
// and `bubo-server undrain`: args is os.Args[1:].
func runDrainCommand(args []string, dir string, now time.Time, signal func(int, syscall.Signal) error) (string, error) {
	if len(args) == 0 {
		return "", errors.New("usage: bubo-server drain [--version v] [--seconds n] | undrain")
	}
	pid, err := readPidFile(dir)
	if err != nil {
		return "", fmt.Errorf("no running server (%v)", err)
	}
	switch args[0] {
	case "drain":
		fs := flag.NewFlagSet("drain", flag.ContinueOnError)
		fs.SetOutput(io.Discard)
		version := fs.String("version", "", "the version being deployed (shown to readers)")
		seconds := fs.Int("seconds", 60, "seconds of warning")
		if err := fs.Parse(args[1:]); err != nil {
			return "", err
		}
		if *seconds <= 0 {
			return "", errors.New("--seconds must be positive")
		}
		req, err := writeDrainFile(dir, *version, *seconds, now)
		if err != nil {
			return "", err
		}
		if err := signal(pid, syscall.SIGUSR1); err != nil {
			return "", fmt.Errorf("signal pid %d: %w", pid, err)
		}
		return fmt.Sprintf("drain requested: version %s, deadline %s", *version, req.Deadline.Format(time.RFC3339)), nil
	case "undrain":
		if err := removeDrainFile(dir); err != nil {
			return "", err
		}
		if err := signal(pid, syscall.SIGUSR2); err != nil {
			return "", fmt.Errorf("signal pid %d: %w", pid, err)
		}
		return "drain cancelled", nil
	}
	return "", fmt.Errorf("unknown command %q", args[0])
}
