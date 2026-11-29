package main

import (
	"bufio"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/log"
)

// Load metrics for one machine, exposed at GET /metrics in the Prometheus text
// format (served at /metrics when BUBO_METRICS_ADDR is set) and summarized in
// one log line a minute. No dependency: the format is a few lines of text.
//
// The number that matters is memory: every interactive session is its own
// Bun process of roughly 150 MB, so the session cap is derived from the
// machine's RAM unless BUBO_MAX_SESSIONS says otherwise.

const (
	sessionMemKB     = 150 * 1024 // what one Bun TUI process costs, with headroom
	reservedMemKB    = 250 * 1024 // the server, the worker, the kernel
	minSessionCap    = 2
	unknownMemoryCap = 50 // no /proc/meminfo (dev on macOS): the old fixed cap
)

// sessionCap is how many interactive sessions this machine should run at once.
// envValue (BUBO_MAX_SESSIONS) wins when it is a positive integer.
func sessionCap(memTotalKB int64, envValue string) int {
	if n, err := strconv.Atoi(strings.TrimSpace(envValue)); err == nil && n > 0 {
		return n
	}
	if memTotalKB <= 0 {
		return unknownMemoryCap
	}
	n := int((memTotalKB - reservedMemKB) / sessionMemKB)
	if n < minSessionCap {
		return minSessionCap
	}
	return n
}

// memTotalKB reads MemTotal from /proc/meminfo; 0 when unavailable.
func memTotalKB() int64 {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) >= 2 && fields[0] == "MemTotal:" {
			n, _ := strconv.ParseInt(fields[1], 10, 64)
			return n
		}
	}
	return 0
}

type metricsSnapshot struct {
	active, peak, cap int
	sessionsTotal     int64
	sessionSeconds    float64
	sessionCount      int64
	cli               map[string]int64
	completions       int64
	refused           int64
	drains            int64
	startedAt         time.Time
	children          []int
}

type metrics struct {
	mu             sync.Mutex
	activeSessions int
	peakSessions   int
	cap            int
	sessionsTotal  int64
	sessionSeconds float64
	sessionCount   int64
	cli            map[string]int64
	completions    int64
	refused        int64
	drains         int64
	startedAt      time.Time
	children       map[int]struct{}
}

func newMetrics() *metrics {
	return &metrics{cli: map[string]int64{}, children: map[int]struct{}{}, startedAt: time.Now()}
}

// stats is the process-wide instance.
var stats = newMetrics()

func (m *metrics) setCap(n int) { m.mu.Lock(); m.cap = n; m.mu.Unlock() }

func (m *metrics) sessionStarted() {
	m.mu.Lock()
	m.activeSessions++
	m.sessionsTotal++
	if m.activeSessions > m.peakSessions {
		m.peakSessions = m.activeSessions
	}
	m.mu.Unlock()
}

func (m *metrics) sessionEnded(d time.Duration) {
	m.mu.Lock()
	if m.activeSessions > 0 {
		m.activeSessions--
	}
	m.sessionSeconds += d.Seconds()
	m.sessionCount++
	m.mu.Unlock()
}

func (m *metrics) sessionRefused() { m.mu.Lock(); m.refused++; m.mu.Unlock() }

// completion counts a Tab press on its own: __complete never enters the per-command counts.
func (m *metrics) completion() { m.mu.Lock(); m.completions++; m.mu.Unlock() }

func (m *metrics) cliCommand(name string) {
	if name == "" {
		name = "(none)"
	}
	m.mu.Lock()
	m.cli[name]++
	m.mu.Unlock()
}

func (m *metrics) drainStarted() { m.mu.Lock(); m.drains++; m.mu.Unlock() }

func (m *metrics) childStarted(pid int) { m.mu.Lock(); m.children[pid] = struct{}{}; m.mu.Unlock() }
func (m *metrics) childEnded(pid int)   { m.mu.Lock(); delete(m.children, pid); m.mu.Unlock() }

func (m *metrics) active() int { m.mu.Lock(); defer m.mu.Unlock(); return m.activeSessions }

func (m *metrics) snapshot() metricsSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	cli := make(map[string]int64, len(m.cli))
	for k, v := range m.cli {
		cli[k] = v
	}
	children := make([]int, 0, len(m.children))
	for pid := range m.children {
		children = append(children, pid)
	}
	sort.Ints(children)
	return metricsSnapshot{
		active: m.activeSessions, peak: m.peakSessions, cap: m.cap, sessionsTotal: m.sessionsTotal,
		sessionSeconds: m.sessionSeconds, sessionCount: m.sessionCount, cli: cli, completions: m.completions,
		refused: m.refused, drains: m.drains, startedAt: m.startedAt, children: children,
	}
}

// childrenRSSBytes sums VmRSS of the running TUI processes from /proc; 0 where /proc is absent.
func (m *metrics) childrenRSSBytes() int64 {
	var total int64
	for _, pid := range m.snapshot().children {
		f, err := os.Open(fmt.Sprintf("/proc/%d/status", pid))
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			fields := strings.Fields(sc.Text())
			if len(fields) >= 2 && fields[0] == "VmRSS:" {
				kb, _ := strconv.ParseInt(fields[1], 10, 64)
				total += kb * 1024
				break
			}
		}
		f.Close()
	}
	return total
}

func escapeLabel(s string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(s)
}

// render writes the Prometheus text exposition. rss supplies the children's
// resident memory so tests can inject a value.
func (m *metrics) render(rss func() int64) string {
	s := m.snapshot()
	var b strings.Builder
	gauge := func(name, help string, v any) {
		fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s gauge\n%s %v\n", name, help, name, name, v)
	}
	counter := func(name, help string, v any) {
		fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s counter\n%s %v\n", name, help, name, name, v)
	}
	gauge("bubo_sessions_active", "Interactive SSH sessions right now.", s.active)
	gauge("bubo_sessions_peak", "Most concurrent interactive sessions since the server started.", s.peak)
	gauge("bubo_session_cap", "Interactive sessions this machine admits at once.", s.cap)
	counter("bubo_sessions_total", "Interactive sessions started since the server started.", s.sessionsTotal)
	counter("bubo_sessions_refused_total", "Connections turned away at the cap.", s.refused)
	fmt.Fprintf(&b, "# HELP bubo_session_seconds Length of finished interactive sessions.\n# TYPE bubo_session_seconds summary\nbubo_session_seconds_sum %g\nbubo_session_seconds_count %d\n", s.sessionSeconds, s.sessionCount)
	fmt.Fprintf(&b, "# HELP bubo_cli_commands_total CLI-mode commands by name.\n# TYPE bubo_cli_commands_total counter\n")
	names := make([]string, 0, len(s.cli))
	for k := range s.cli {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		fmt.Fprintf(&b, "bubo_cli_commands_total{command=\"%s\"} %d\n", escapeLabel(k), s.cli[k])
	}
	counter("bubo_completions_total", "Shell Tab presses answered (__complete), apart from the CLI commands.", s.completions)
	counter("bubo_drains_total", "Drains started (deploys that warned live sessions).", s.drains)
	gauge("bubo_children_rss_bytes", "Resident memory of the running TUI processes.", rss())
	gauge("bubo_uptime_seconds", "Seconds since the server started.", int64(time.Since(s.startedAt).Seconds()))
	return b.String()
}

// summary is the one-line load trace written to the log.
func (m *metrics) summary(rss func() int64) string {
	s := m.snapshot()
	return fmt.Sprintf("sessions=%d peak=%d cap=%d children_rss_mb=%d", s.active, s.peak, s.cap, rss()/(1024*1024))
}

func (m *metrics) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		fmt.Fprint(w, m.render(m.childrenRSSBytes))
	})
}

// logSummaryEvery writes the summary line on a timer while anything is
// connected, and once when the last session leaves, so an idle server stays quiet.
func (m *metrics) logSummaryEvery(d time.Duration) {
	go func() {
		wasBusy := false
		for range time.Tick(d) {
			busy := m.active() > 0
			if busy || wasBusy {
				log.Info("load " + m.summary(m.childrenRSSBytes))
			}
			wasBusy = busy
		}
	}()
}
