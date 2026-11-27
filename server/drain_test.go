package main

import (
	"fmt"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

func TestDrainFileRoundTrip(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 22, 18, 3, 0, 0, time.UTC)
	req, err := writeDrainFile(dir, "0.17.0", 60, now)
	if err != nil {
		t.Fatal(err)
	}
	if req.Version != "0.17.0" || !req.Deadline.Equal(now.Add(60*time.Second)) {
		t.Fatalf("%+v", req)
	}
	got, err := readDrainFile(dir)
	if err != nil || got.Version != "0.17.0" || !got.Deadline.Equal(req.Deadline) {
		t.Fatalf("%+v %v", got, err)
	}
	if err := removeDrainFile(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := readDrainFile(dir); err == nil {
		t.Fatal("read after remove should fail")
	}
	if err := removeDrainFile(dir); err != nil {
		t.Fatal("removing an absent file is not an error")
	}
}

func TestDrainFileEmptyVersion(t *testing.T) {
	dir := t.TempDir()
	if _, err := writeDrainFile(dir, "", 20, time.Now()); err != nil {
		t.Fatal(err)
	}
	got, _ := readDrainFile(dir)
	if got.Version != "" {
		t.Fatalf("%q", got.Version)
	}
}

func TestPidFile(t *testing.T) {
	dir := t.TempDir()
	if _, err := readPidFile(dir); err == nil {
		t.Fatal("no pid file yet")
	}
	if err := writePidFile(dir, 4242); err != nil {
		t.Fatal(err)
	}
	if pid, err := readPidFile(dir); err != nil || pid != 4242 {
		t.Fatalf("%d %v", pid, err)
	}
	removePidFile(dir)
	if _, err := readPidFile(dir); err == nil {
		t.Fatal("removed")
	}
}

func TestDrainRefusalCopy(t *testing.T) {
	if got := drainRefusal("0.17.0"); got != "Bubo is updating to 0.17.0. Please reconnect in a minute." {
		t.Fatal(got)
	}
	if got := drainRefusal(""); got != "Bubo is updating. Please reconnect in a minute." {
		t.Fatal(got)
	}
}

type fakeSignals struct {
	mu   sync.Mutex
	sent []string
}

func (f *fakeSignals) signal(pid int, sig syscall.Signal) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, fmt.Sprintf("%d:%v", pid, sig))
	return nil
}

func (f *fakeSignals) all() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.sent...)
}

func TestDrainerBeginSignalsChildrenAndKillsStragglers(t *testing.T) {
	f := &fakeSignals{}
	killed := make(chan int, 2)
	d := newDrainer(f.signal, func() []int { return []int{11, 12} }, func(pid int) { killed <- pid })
	now := time.Now()
	d.begin(drainRequest{Version: "0.17.0", Deadline: now.Add(-5 * time.Second)}, now) // a past deadline: children still get the grace period
	if _, ok := d.active(); !ok {
		t.Fatal("active")
	}
	sent := f.all()
	if len(sent) != 2 || sent[0] != "11:user defined signal 1" || sent[1] != "12:user defined signal 1" {
		t.Fatalf("children signalled before anything else: %v", sent)
	}
	select {
	case <-killed:
		t.Fatal("killed before the grace period: the child had no chance to exit cleanly")
	case <-time.After(1 * time.Second):
	}
	select {
	case <-killed:
	case <-time.After(7 * time.Second):
		t.Fatal("straggler not killed")
	}
}

func TestDrainerSecondBeginReplacesAndCancelClears(t *testing.T) {
	f := &fakeSignals{}
	d := newDrainer(f.signal, func() []int { return []int{7} }, func(int) { t.Error("must not kill after cancel") })
	now := time.Now()
	d.begin(drainRequest{Version: "0.17.0", Deadline: now.Add(time.Hour)}, now)
	d.begin(drainRequest{Version: "0.17.1", Deadline: now.Add(2 * time.Hour)}, now)
	req, _ := d.active()
	if req.Version != "0.17.1" {
		t.Fatal(req.Version)
	}
	d.cancel()
	if _, ok := d.active(); ok {
		t.Fatal("cancelled")
	}
	sent := f.all()
	if last := sent[len(sent)-1]; last != "7:user defined signal 2" {
		t.Fatal(last)
	}
}

func TestRunDrainCommand(t *testing.T) {
	dir := t.TempDir()
	f := &fakeSignals{}
	if _, err := runDrainCommand([]string{"drain", "--version", "0.17.0"}, dir, time.Now(), f.signal); err == nil {
		t.Fatal("no pid file: error")
	}
	writePidFile(dir, 99)
	out, err := runDrainCommand([]string{"drain", "--version", "0.17.0", "--seconds", "60"}, dir, time.Now(), f.signal)
	if err != nil || !strings.HasPrefix(out, "drain requested: version 0.17.0, deadline ") {
		t.Fatalf("%q %v", out, err)
	}
	if req, _ := readDrainFile(dir); req.Version != "0.17.0" {
		t.Fatal(req)
	}
	if f.all()[0] != "99:user defined signal 1" {
		t.Fatal(f.all())
	}
	out, err = runDrainCommand([]string{"undrain"}, dir, time.Now(), f.signal)
	if err != nil || out != "drain cancelled" {
		t.Fatalf("%q %v", out, err)
	}
	if _, err := readDrainFile(dir); err == nil {
		t.Fatal("file removed")
	}
	if f.all()[1] != "99:user defined signal 2" {
		t.Fatal(f.all())
	}
	if _, err := runDrainCommand([]string{"drain", "--seconds", "x"}, dir, time.Now(), f.signal); err == nil {
		t.Fatal("bad seconds")
	}
}

func TestInteractiveRefusalWhileDraining(t *testing.T) {
	drain = newDrainer(func(int, syscall.Signal) error { return nil }, func() []int { return nil }, func(int) {})
	defer func() { drain = nil }()
	if _, refused := interactiveRefusal(); refused {
		t.Fatal("not draining")
	}
	drain.begin(drainRequest{Version: "0.17.0", Deadline: time.Now().Add(time.Minute)}, time.Now())
	line, refused := interactiveRefusal()
	if !refused || line != "Bubo is updating to 0.17.0. Please reconnect in a minute." {
		t.Fatalf("%q %v", line, refused)
	}
	drain.cancel()
}

func TestInteractiveRefusalWithoutDrainer(t *testing.T) {
	drain = nil
	if line, refused := interactiveRefusal(); refused || line != "" {
		t.Fatalf("%q %v", line, refused)
	}
}
