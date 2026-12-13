package main

import (
	"io"
	"sync"
	"sync/atomic"
	"time"

	"github.com/charmbracelet/log"
	"github.com/charmbracelet/ssh"
	gossh "golang.org/x/crypto/ssh"
)

// Server keepalive. A client whose network has gone away (a laptop that slept,
// a Wi-Fi address that was dropped) sends nothing, and TCP alone can take a
// very long time to notice. So the server asks each authenticated connection
// for a reply every keepaliveInterval, as OpenSSH's ClientAliveInterval does;
// any reply counts, success or failure (OpenSSH answers failure), and so
// does anything the client sent since the last tick: some clients (libssh2,
// some mobile apps) never answer the request at all. After keepaliveMisses
// intervals in a row with neither, the connection is closed and the session
// ends on its own, with a line in the log saying why.

const keepaliveRequest = "keepalive@openssh.com"

// Package variables so tests can shorten them.
var (
	keepaliveInterval = 15 * time.Second
	keepaliveMisses   = 3
)

// keepaliveConn is the part of an SSH connection keepAlive uses (*gossh.ServerConn).
type keepaliveConn interface {
	SendRequest(name string, wantReply bool, payload []byte) (bool, []byte, error)
	Wait() error
	Close() error
}

// keepAlive pings conn until it closes, or closes it when it stops answering.
// typed, when not nil, counts what the client sent on its channels; a tick
// that sees it grow is no miss. id names the session in the log, and fields
// (key-value pairs) are added to its line. It returns when the connection has
// closed.
func keepAlive(conn keepaliveConn, id string, typed *atomic.Int64, fields ...any) {
	var lastTyped int64
	typedSince := func() bool {
		if typed == nil {
			return false
		}
		n := typed.Load()
		grew := n != lastTyped
		lastTyped = n
		return grew
	}
	closed := make(chan struct{})
	go func() { conn.Wait(); close(closed) }()

	// At most one request is in flight (x/crypto/ssh serializes global
	// requests anyway); the channel's room means its goroutine never blocks.
	answers := make(chan error, 1)
	inFlight := false
	send := func() {
		inFlight = true
		go func() {
			_, _, err := conn.SendRequest(keepaliveRequest, true, nil)
			answers <- err
		}()
	}
	lastReply := time.Now()
	misses := 0
	ticker := time.NewTicker(keepaliveInterval)
	defer ticker.Stop()
	send()
	for {
		select {
		case <-closed:
			return
		case err := <-answers:
			inFlight = false
			if err != nil {
				return // the connection is closing; closed follows
			}
			lastReply, misses = time.Now(), 0
		case <-ticker.C:
			grew := typedSince()
			if grew {
				lastReply, misses = time.Now(), 0
			}
			if !inFlight {
				send()
				continue
			}
			if grew {
				continue // the client sent something this interval: alive, whatever became of the request
			}
			misses++
			if misses >= keepaliveMisses {
				log.Warn("client unreachable", append([]any{"session", id, "since_reply", time.Since(lastReply).Round(time.Second).String()}, fields...)...)
				conn.Close()
				<-closed
				return
			}
		}
	}
}

// keepaliveStarted marks connections already being pinged, so a second
// session on one connection does not start a second keepalive.
var keepaliveStarted sync.Map // *gossh.ServerConn → *atomic.Int64 (what the client has sent)

// keepConnAlive starts keepAlive for the session's connection, once per
// connection, and returns what to call when the client sends data (typing,
// piped input), which counts as an answer.
func keepConnAlive(ctx ssh.Context, id string, fields ...any) (typed func()) {
	if ctx == nil {
		return func() {}
	}
	conn, ok := ctx.Value(ssh.ContextKeyConn).(*gossh.ServerConn)
	if !ok || conn == nil {
		return func() {}
	}
	n, already := keepaliveStarted.LoadOrStore(conn, new(atomic.Int64))
	count := n.(*atomic.Int64)
	if !already {
		go func() {
			keepAlive(conn, id, count, fields...)
			keepaliveStarted.Delete(conn)
		}()
	}
	return func() { count.Add(1) }
}

// typedReader counts each read with data as the client answering (keepConnAlive).
type typedReader struct {
	r     io.Reader
	typed func()
}

func (t typedReader) Read(p []byte) (int, error) {
	n, err := t.r.Read(p)
	if n > 0 {
		t.typed()
	}
	return n, err
}
