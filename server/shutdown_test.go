package main

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestStopSSHGraceful(t *testing.T) {
	closed := false
	forced, err := stopSSH(func(context.Context) error { return nil }, func() error { closed = true; return nil }, time.Second)
	if forced || err != nil || closed {
		t.Fatalf("a clean shutdown closed things: forced=%v err=%v closed=%v", forced, err, closed)
	}
}

func TestStopSSHClosesWhatIsLeftAfterTheWait(t *testing.T) {
	closed := false
	start := time.Now()
	// A connection that never ends on its own: shutdown returns only when its context does.
	forced, err := stopSSH(func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() }, func() error { closed = true; return nil }, 50*time.Millisecond)
	if !forced || err != nil || !closed {
		t.Fatalf("forced=%v err=%v closed=%v", forced, err, closed)
	}
	if d := time.Since(start); d < 40*time.Millisecond || d > 2*time.Second {
		t.Fatalf("waited %v, want about 50ms", d)
	}
}

func TestStopSSHReportsAFailedClose(t *testing.T) {
	boom := errors.New("boom")
	forced, err := stopSSH(func(context.Context) error { return context.DeadlineExceeded }, func() error { return boom }, time.Millisecond)
	if !forced || !errors.Is(err, boom) {
		t.Fatalf("forced=%v err=%v", forced, err)
	}
}
