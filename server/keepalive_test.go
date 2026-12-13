package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/charmbracelet/log"
	gossh "golang.org/x/crypto/ssh"
)

// sshPair is a real SSH handshake over loopback TCP: the server side (what
// keepAlive pings) and the client's incoming global requests, which each test
// answers its own way.
func sshPair(t *testing.T) (*gossh.ServerConn, <-chan *gossh.Request, gossh.Conn) {
	t.Helper()
	_, hostPriv, _ := ed25519.GenerateKey(rand.Reader)
	hostSigner, err := gossh.NewSignerFromKey(hostPriv)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &gossh.ServerConfig{NoClientAuth: true}
	cfg.AddHostKey(hostSigner)
	// Loopback TCP, not net.Pipe: both sides write their version line first, which an unbuffered pipe deadlocks on.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	b, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	a, err := ln.Accept()
	if err != nil {
		t.Fatal(err)
	}
	type result struct {
		conn *gossh.ServerConn
		err  error
	}
	srvCh := make(chan result, 1)
	go func() {
		conn, chans, reqs, err := gossh.NewServerConn(a, cfg)
		if err == nil {
			go gossh.DiscardRequests(reqs)
			go func() {
				for ch := range chans {
					ch.Reject(gossh.Prohibited, "no")
				}
			}()
		}
		srvCh <- result{conn, err}
	}()
	cconn, _, creqs, err := gossh.NewClientConn(b, "pipe", &gossh.ClientConfig{User: "t", HostKeyCallback: gossh.InsecureIgnoreHostKey()})
	if err != nil {
		t.Fatal(err)
	}
	r := <-srvCh
	if r.err != nil {
		t.Fatal(r.err)
	}
	t.Cleanup(func() { cconn.Close(); r.conn.Close() })
	return r.conn, creqs, cconn
}

func shortKeepalive(t *testing.T, every time.Duration, misses int) {
	t.Helper()
	oldI, oldM := keepaliveInterval, keepaliveMisses
	keepaliveInterval, keepaliveMisses = every, misses
	t.Cleanup(func() { keepaliveInterval, keepaliveMisses = oldI, oldM })
}

func captureLog(t *testing.T) *syncBuffer {
	t.Helper()
	buf := &syncBuffer{}
	old := log.Default()
	log.SetDefault(log.New(buf))
	t.Cleanup(func() { log.SetDefault(old) })
	return buf
}

func TestKeepaliveClosesAClientThatStopsAnswering(t *testing.T) {
	shortKeepalive(t, 40*time.Millisecond, 3)
	logs := captureLog(t)
	srv, creqs, _ := sshPair(t)
	go func() {
		for req := range creqs { // received, never answered: a client whose network has gone
			if req.Type != keepaliveRequest {
				req.Reply(false, nil)
			}
		}
	}()
	done := make(chan struct{})
	start := time.Now()
	go func() { keepAlive(srv, "S1", nil, "user", "FPcmd", "command", "list"); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("keepAlive did not give up on a client that never answers")
	}
	if took := time.Since(start); took < 3*keepaliveInterval {
		t.Fatalf("closed after %v, before three intervals", took)
	}
	waitClosed := make(chan error, 1)
	go func() { waitClosed <- srv.Wait() }()
	select {
	case <-waitClosed:
	case <-time.After(time.Second):
		t.Fatal("the connection was not closed")
	}
	line := logs.String()
	// A command's id is seen nowhere else, so the line also names who and what.
	if !strings.Contains(line, "client unreachable") || !strings.Contains(line, "S1") || !strings.Contains(line, "since_reply") || !strings.Contains(line, "user=FPcmd") || !strings.Contains(line, "command=list") {
		t.Fatalf("log line: %q", line)
	}
}

func TestKeepaliveKeepsAClientThatAnswersFailure(t *testing.T) {
	shortKeepalive(t, 20*time.Millisecond, 3)
	logs := captureLog(t)
	srv, creqs, cconn := sshPair(t)
	var mu sync.Mutex
	seen := 0
	go func() {
		for req := range creqs { // OpenSSH answers keepalive@openssh.com with failure
			if req.Type == keepaliveRequest {
				mu.Lock()
				seen++
				mu.Unlock()
			}
			req.Reply(false, nil)
		}
	}()
	done := make(chan struct{})
	go func() { keepAlive(srv, "S2", nil); close(done) }()
	time.Sleep(20 * keepaliveInterval)
	select {
	case <-done:
		t.Fatal("keepAlive ended a connection whose client answers")
	default:
	}
	mu.Lock()
	n := seen
	mu.Unlock()
	if n < 5 {
		t.Fatalf("only %d keepalives reached the client", n)
	}
	if strings.Contains(logs.String(), "client unreachable") {
		t.Fatalf("logged unreachable for a live client: %q", logs.String())
	}
	// Closing the connection ends the goroutine: nothing leaks.
	cconn.Close()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("keepAlive outlived its connection")
	}
}

func TestKeepaliveEndsWithItsConnectionBetweenPings(t *testing.T) {
	shortKeepalive(t, time.Hour, 3) // no ping is due: only the close can end it
	srv, creqs, _ := sshPair(t)
	go gossh.DiscardRequests(creqs)
	done := make(chan struct{})
	go func() { keepAlive(srv, "S3", nil); close(done) }()
	time.Sleep(20 * time.Millisecond)
	srv.Close()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("keepAlive outlived its connection")
	}
}

// Some clients (libssh2, some mobile apps) never answer keepalive@openssh.com.
// Their typing reaches the server, so it counts as an answer: a client that
// types stays, and one silent on both counts is closed after the misses.
func TestKeepaliveKeepsAClientThatIgnoresItButTypes(t *testing.T) {
	shortKeepalive(t, 30*time.Millisecond, 3)
	logs := captureLog(t)
	srv, creqs, _ := sshPair(t)
	go func() {
		for req := range creqs { // never answered
			if req.Type != keepaliveRequest {
				req.Reply(false, nil)
			}
		}
	}()
	var typed atomic.Int64
	stopTyping := make(chan struct{})
	go func() {
		tick := time.NewTicker(keepaliveInterval / 2)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				typed.Add(1)
			case <-stopTyping:
				return
			}
		}
	}()
	done := make(chan struct{})
	go func() { keepAlive(srv, "S4", &typed, "user", "FPtype"); close(done) }()
	time.Sleep(15 * keepaliveInterval)
	select {
	case <-done:
		t.Fatal("closed a client that was typing")
	default:
	}
	close(stopTyping)
	stopped := time.Now()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("not closed once typing stopped too")
	}
	if took := time.Since(stopped); took < 2*keepaliveInterval {
		t.Fatalf("closed %v after typing stopped, before the misses", took)
	}
	if !strings.Contains(logs.String(), "client unreachable") || !strings.Contains(logs.String(), "user=FPtype") {
		t.Fatalf("log: %q", logs.String())
	}
}

// keepConnAlive's typed function is harmless without a connection.
func TestKeepConnAliveTypedWithoutAConnection(t *testing.T) {
	typed := keepConnAlive(nil, "S5")
	typed() // no connection: nothing to count, and no panic
}

// typedReader counts each read that carried data, and passes the data on.
func TestTypedReaderCountsReadsWithData(t *testing.T) {
	var n atomic.Int64
	r := typedReader{r: strings.NewReader("abc"), typed: func() { n.Add(1) }}
	b, err := io.ReadAll(r)
	if err != nil || string(b) != "abc" || n.Load() != 1 {
		t.Fatalf("read %q, err %v, counted %d", b, err, n.Load())
	}
}

// The wiring in main.go: every session and command starts the keepalive,
// interactive ones with the user named, and every read from the client
// (an interactive session's typing, local or hosted, and a command's piped
// input) counts as an answer.
func TestKeepaliveIsStartedForSessionsAndCommands(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	m := string(src)
	for _, want := range []string{
		`typed := keepConnAlive(s.Context(), "tui", "user", userId)`,
		`io.Copy(ptmx, typedReader{r: s, typed: typed})`,
		`typed := keepConnAlive(s.Context(), "command", "user", userId, "command", loggedCommand(cmdArgs))`,
		`cmd.Stdin = typedReader{r: s, typed: typed}`,
	} {
		if !strings.Contains(m, want) {
			t.Errorf("main.go lacks %s", want)
		}
	}
}

type syncBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}
func (s *syncBuffer) String() string { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }
