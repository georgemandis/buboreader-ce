package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/charmbracelet/log"
	"github.com/charmbracelet/ssh"
	"github.com/charmbracelet/wish"
	"github.com/charmbracelet/wish/logging"
	"github.com/creack/pty"
	gossh "golang.org/x/crypto/ssh"
)

const (
	host = "0.0.0.0"
	port = "2222"
)

func getEnvOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

var (
	dbPath    = getEnvOrDefault("BUBO_DB_PATH", "data/bubo.db")
	tuiBinary = getEnvOrDefault("BUBO_TUI_BINARY", "../src/bubo")
)

var (
	connCount      int
	connMu         sync.Mutex
	maxConnections = sessionCap(memTotalKB(), os.Getenv("BUBO_MAX_SESSIONS")) // see metrics.go
)

func sanitizeFingerprint(fp string) string {
	fp = strings.TrimPrefix(fp, "SHA256:")
	fp = strings.ReplaceAll(fp, "+", "-")
	fp = strings.ReplaceAll(fp, "/", "_")
	fp = strings.ReplaceAll(fp, "=", "")
	return fp
}

// drain is the server's draining state (nil until main sets it up).
var drain *drainer

// interactiveRefusal is the line a new interactive session gets while a
// drain is on, and whether to refuse at all.
func interactiveRefusal() (string, bool) {
	if drain == nil {
		return "", false
	}
	req, ok := drain.active()
	if !ok {
		return "", false
	}
	return drainRefusal(req.Version), true
}

func main() {
	dataDir := filepath.Dir(dbPath)
	if len(os.Args) > 1 && (os.Args[1] == "drain" || os.Args[1] == "undrain") {
		out, err := runDrainCommand(os.Args[1:], dataDir, time.Now(), func(pid int, sig syscall.Signal) error { return syscall.Kill(pid, sig) })
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		fmt.Println(out)
		return
	}

	hostKey, hostKeySource := hostKeyOption(os.Getenv("BUBO_HOST_KEY"))
	keysPath, anyKey := authorizedKeysPath(), allowAnyKey()
	s, err := wish.NewServer(
		wish.WithAddress(fmt.Sprintf("%s:%s", host, port)),
		hostKey,
		wish.WithPublicKeyAuth(func(_ ssh.Context, key ssh.PublicKey) bool {
			return keyAllowed(keysPath, anyKey, key)
		}),
		wish.WithMiddleware(
			tuiMiddleware(),
			logging.Middleware(),
		),
	)
	if err != nil {
		log.Fatal("Could not create server", "error", err)
	}

	done := make(chan os.Signal, 1)
	signal.Notify(done, os.Interrupt, syscall.SIGINT, syscall.SIGTERM)

	// Drains (deploys): see drain.go. A leftover request from the previous
	// process is stale; the pid file lets `bubo-server drain` find us.
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		log.Warn("could not create the data directory", "dir", dataDir, "error", err)
	}
	if err := removeDrainFile(dataDir); err != nil {
		log.Warn("could not remove a stale drain file", "error", err)
	}
	if err := writePidFile(dataDir, os.Getpid()); err != nil {
		log.Warn("could not write the pid file; `bubo-server drain` will not find this process", "error", err)
	}
	defer removePidFile(dataDir)
	drain = newDrainer(
		func(pid int, sig syscall.Signal) error { return syscall.Kill(pid, sig) },
		func() []int { return stats.snapshot().children },
		func(pid int) { syscall.Kill(pid, syscall.SIGKILL) },
	)
	drainSignals := make(chan os.Signal, 2)
	signal.Notify(drainSignals, syscall.SIGUSR1, syscall.SIGUSR2)
	go func() {
		for sig := range drainSignals {
			switch sig {
			case syscall.SIGUSR1:
				req, err := readDrainFile(dataDir)
				if err != nil {
					log.Warn("SIGUSR1 without a readable drain file; ignored", "error", err)
					continue
				}
				drain.begin(req, time.Now())
				stats.drainStarted()
				log.Info("drain started", "version", req.Version, "sessions", stats.active(), "deadline", req.Deadline.Format(time.RFC3339))
			case syscall.SIGUSR2:
				drain.cancel()
				log.Info("drain canceled")
			}
		}
	}()

	log.Info("Starting Bubo Reader SSH server", "host", host, "port", port, "session_cap", maxConnections, "mem_total_mb", memTotalKB()/1024)
	log.Info("host key: " + hostKeySource)
	logAuthorizedKeys(keysPath, anyKey)
	stats.setCap(maxConnections)
	stats.logSummaryEvery(time.Minute)
	go func() {
		if err := s.ListenAndServe(); err != nil && err != ssh.ErrServerClosed {
			log.Fatal("Server error", "error", err)
		}
	}()

	// Optional: load metrics in the Prometheus text format, for whoever runs
	// this server and wants a graph. Off unless BUBO_METRICS_ADDR is set
	// (for example ":9090").
	var httpSrv *http.Server
	if addr := os.Getenv("BUBO_METRICS_ADDR"); addr != "" {
		mux := http.NewServeMux()
		mux.Handle("GET /metrics", stats.handler())
		httpSrv = &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
		log.Info("Serving metrics", "addr", addr)
		go func() {
			if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Fatal("metrics server error", "error", err)
			}
		}()
	}

	<-done
	if _, draining := drain.active(); !draining {
		// A plain stop (docker stop, Ctrl-C, a host restart): warn the live
		// sessions briefly (no version to show) before the real shutdown.
		// Give the stop at least 30 seconds (docker stop -t 30) for this.
		now := time.Now()
		if req, err := writeDrainFile(dataDir, "", 20, now); err == nil {
			drain.begin(req, now)
			stats.drainStarted()
			log.Info("drain started (shutdown fallback)", "sessions", stats.active(), "deadline", req.Deadline.Format(time.RFC3339))
			time.Sleep(time.Until(req.Deadline))
		} else {
			log.Warn("could not write the fallback drain file", "error", err)
		}
	}
	log.Info("Shutting down...")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if httpSrv != nil {
		if err := httpSrv.Shutdown(ctx); err != nil {
			log.Error("metrics server shutdown error", "error", err)
		}
	}
	// Not a fatal error when connections are still open after the wait: they are closed (shutdown.go).
	if forced, err := stopSSH(s.Shutdown, s.Close, sshStopWait); err != nil {
		log.Error("Shutdown error", "error", err)
	} else if forced {
		log.Info("closed the connections still open after the wait")
	}
}

func tuiMiddleware() wish.Middleware {
	return func(next ssh.Handler) ssh.Handler {
		return func(s ssh.Session) {
			cmdArgs := s.Command()
			connMu.Lock()
			if connCount >= maxConnections {
				connMu.Unlock()
				stats.sessionRefused()
				log.Warn("session refused at the cap", "cap", maxConnections)
				refuse(s, cmdArgs, "Bubo is full right now. Please try again in a few minutes.")
				return
			}
			connCount++
			connMu.Unlock()
			defer func() {
				connMu.Lock()
				connCount--
				connMu.Unlock()
			}()

			// A client that did not take the post-quantum key exchange (pq.go).
			kex := sessionKex(s)
			if turnAway, note := pqRefuses(pqModeFrom(os.Getenv(pqEnv), pqWarn), kex); note {
				log.Warn("connection without post-quantum key exchange", "kex", kex, "client", s.Context().ClientVersion(), "refused", turnAway)
				if turnAway {
					refuse(s, cmdArgs, pqRefusal)
					return
				}
			}

			if s.PublicKey() == nil {
				refuse(s, cmdArgs, "A public key is required. Connect with: ssh -i ~/.ssh/id_ed25519 <this server>")
				return
			}

			userKey := gossh.FingerprintSHA256(s.PublicKey())
			userId := sanitizeFingerprint(userKey)
			if len(cmdArgs) > 0 {
				handleCliMode(s, userId, cmdArgs)
				return
			}

			if line, refused := interactiveRefusal(); refused {
				stats.sessionRefused()
				wish.Println(s, line)
				return
			}
			handleInteractiveMode(s, userId)
		}
	}
}

// completeCommand is what a shell's Tab completion runs over SSH.
const completeCommand = "__complete"

// isCompletion is whether the command is a Tab press. A leading flag is never a command.
func isCompletion(cmdArgs []string) bool {
	return len(cmdArgs) > 0 && cmdArgs[0] == completeCommand
}

// refusalSession is the part of a session a refusal touches.
type refusalSession interface {
	io.Writer
	Stderr() io.ReadWriter
	Exit(code int) error
}

// refuse turns a session away before its command runs. A Tab press gets
// nothing at all, on stdout or stderr, and exits 0: any line would become a
// completion candidate. Any other command gets line on stderr and exits 1, so
// a refusal never reaches whatever reads its output (`… completions install | sh`).
// An interactive session gets line on its terminal, as it always has.
func refuse(s refusalSession, cmdArgs []string, line string) {
	if isCompletion(cmdArgs) {
		s.Exit(0)
		return
	}
	if len(cmdArgs) > 0 {
		fmt.Fprintln(s.Stderr(), line)
		s.Exit(1)
		return
	}
	fmt.Fprintln(s, line)
}

func handleCliMode(s ssh.Session, userId string, cmdArgs []string) {
	if isCompletion(cmdArgs) {
		stats.completion()
	} else if len(cmdArgs) > 0 {
		stats.cliCommand(cmdArgs[0])
	} else {
		stats.cliCommand("")
	}
	// A command left waiting on a client that has gone is ended too; the line names who and what.
	typed := keepConnAlive(s.Context(), "command", "user", userId, "command", loggedCommand(cmdArgs))
	if ok, msg := cliCommandAllowed(cmdArgs); !ok {
		fmt.Fprintln(s.Stderr(), msg)
		s.Exit(1)
		return
	}
	args := buildCliArgs(userId, dbPath, cmdArgs)

	cmd := exec.Command(binaryFor(cmdArgs), args...)
	cmd.Dir = "."
	cmd.Env = childEnv(os.Environ())
	cmd.Stderr = s.Stderr()

	// Only wire the client's stdin to the child for commands that consume it.
	// If we set cmd.Stdin = s unconditionally, Go's exec spawns a copy goroutine
	// that cmd.Wait blocks on until the client closes its stdin — which a plain
	// `ssh host export` never does — so the session would hang after producing
	// its output. Piping input (`… | ssh host import`) still closes stdin at EOF.
	if commandReadsStdin(cmdArgs) {
		cmd.Stdin = typedReader{r: s, typed: typed} // piped input counts as an answer to the keepalive
	}

	// Copy the child's stdout to the session through an explicit pipe rather
	// than aliasing cmd.Stdout = s. Exit()/Close() tears the SSH channel down
	// without draining buffered writes, so for a large payload (e.g. a multi-KB
	// EPUB) the tail — including the zip's end-of-central-directory record — can
	// be dropped, producing a truncated, unreadable file on the client. Draining
	// the pipe with io.Copy *before* calling Exit guarantees every byte the child
	// wrote has been handed to the channel first.
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		log.Error("CLI stdout pipe failed", "error", err, "command", loggedCommand(cmdArgs))
		s.Exit(1)
		return
	}

	if err := cmd.Start(); err != nil {
		log.Error("CLI command failed to start", "error", err, "command", loggedCommand(cmdArgs))
		s.Exit(1)
		return
	}

	if _, err := io.Copy(s, stdout); err != nil {
		log.Error("CLI stdout copy failed", "error", err, "command", loggedCommand(cmdArgs))
	}

	// Exit the SSH session with the child's status so the client disconnects
	// cleanly once the command finishes. Reached only after the stdout copy
	// above has fully drained.
	err = cmd.Wait()
	code, refused := childExit(err)
	if refused {
		log.Info("command refused", "command", loggedCommand(cmdArgs))
	} else if err != nil {
		log.Error("CLI command failed", "error", err, "command", loggedCommand(cmdArgs))
	}
	s.Exit(code)
}

// childExit is the status a command's session exits with, and whether the
// command refused (exit 1: the reader's mistake, a line on stderr, not the
// server's). Any other status, a signal, or a failure to wait is an error.
func childExit(err error) (code int, refused bool) {
	if err == nil {
		return 0, false
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr.ExitCode(), exitErr.ExitCode() == 1
	}
	return 1, false
}

// commandReadsStdin reports whether the subcommand consumes piped stdin. Keep in
// sync with src/tui.tsx: a bare `import` (OPML on stdin; `import <url>` fetches
// it instead), and `crosspoint` with no file argument (the EPUB on stdin).
// Wiring stdin to a command that never reads it hangs the session.
func commandReadsStdin(cmdArgs []string) bool {
	if len(cmdArgs) == 0 {
		return false
	}
	switch cmdArgs[0] {
	case "import":
		return len(cmdArgs) == 1
	case "crosspoint":
		// Mirror src/cli.ts crosspointFileArg: skip a space-form "--host <value>"
		// pair; any other non-flag token is a file.
		rest := cmdArgs[1:]
		for i := 0; i < len(rest); i++ {
			if rest[i] == "--host" {
				i++
				continue
			}
			if !strings.HasPrefix(rest[i], "-") {
				return false
			}
		}
		return true
	}
	return false
}

// terminalSize is the size the reader is drawn at. A client that reports no
// size (a scripted `ssh -tt`, for one) gets 80x24 rather than a reader with
// no room to draw in.
func terminalSize(width, height int) (int, int) {
	if width <= 0 || height <= 0 {
		return 80, 24
	}
	return width, height
}

func handleInteractiveMode(s ssh.Session, userId string) {
	ppty, winCh, ok := s.Pty()
	if !ok {
		wish.Println(s, "A terminal is required. Omit the command to use Bubo Reader interactively.")
		return
	}

	// A reader whose network has gone is noticed and the session ended (keepalive.go); their typing counts as an answer.
	typed := keepConnAlive(s.Context(), "tui", "user", userId)
	stats.sessionStarted()
	sessionStart := time.Now()
	defer func() { stats.sessionEnded(time.Since(sessionStart)) }()

	cols, rows := terminalSize(ppty.Window.Width, ppty.Window.Height)
	cmd := exec.Command(tuiBinary, "--user-id="+userId, "--db="+dbPath)
	cmd.Dir = "."
	cmd.Env = append(childEnv(os.Environ()),
		fmt.Sprintf("TERM=%s", ppty.Term),
		fmt.Sprintf("COLUMNS=%d", cols),
		fmt.Sprintf("LINES=%d", rows),
	)

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Rows: uint16(rows),
		Cols: uint16(cols),
	})
	if err != nil {
		log.Error("Failed to start TUI", "error", err)
		wish.Println(s, "Failed to start Bubo Reader. Please try again.")
		return
	}
	defer ptmx.Close()
	stats.childStarted(cmd.Process.Pid)
	defer stats.childEnded(cmd.Process.Pid)

	go func() {
		for win := range winCh {
			w, h := terminalSize(win.Width, win.Height)
			pty.Setsize(ptmx, &pty.Winsize{Rows: uint16(h), Cols: uint16(w)})
		}
	}()

	go func() { io.Copy(ptmx, typedReader{r: s, typed: typed}) }()
	io.Copy(s, ptmx)

	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		cmd.Process.Kill()
	}
}

// loggedCommand is the only part of a CLI invocation that reaches the log:
// arguments (feed URLs, search terms) never do.
func loggedCommand(cmdArgs []string) string {
	if len(cmdArgs) == 0 {
		return ""
	}
	return cmdArgs[0]
}
