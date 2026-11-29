package main

import (
	"strings"
	"testing"
	"time"
)

func TestSessionCapFromMemory(t *testing.T) {
	cases := []struct {
		memKB int64
		env   string
		want  int
	}{
		{987864, "", 4},           // a 1 GB machine: (965 MB - 250 MB) / 150 MB
		{2 * 1024 * 1024, "", 11}, // (2048 - 250) / 150, floored
		{4 * 1024 * 1024, "", 25},
		{8 * 1024 * 1024, "", 52},
		{256 * 1024, "", 2}, // never below two
		{0, "", 50},         // unknown memory (no /proc/meminfo): the old default
		{987864, "9", 9},    // the env var wins
		{987864, "junk", 4}, // a bad env var is ignored
	}
	for _, c := range cases {
		if got := sessionCap(c.memKB, c.env); got != c.want {
			t.Errorf("sessionCap(%d, %q) = %d, want %d", c.memKB, c.env, got, c.want)
		}
	}
}

func TestMetricsCountersAndExposition(t *testing.T) {
	m := newMetrics()
	m.sessionStarted()
	m.sessionStarted()
	m.sessionEnded(90 * time.Second)
	m.cliCommand("list")
	m.cliCommand("list")
	m.cliCommand("stats")
	m.drainStarted()
	m.setCap(4)
	out := m.render(func() int64 { return 300 * 1024 * 1024 })
	for _, want := range []string{
		"# TYPE bubo_sessions_active gauge\nbubo_sessions_active 1\n",
		"bubo_sessions_peak 2\n",
		"# TYPE bubo_sessions_total counter\nbubo_sessions_total 2\n",
		"bubo_session_seconds_sum 90\n",
		"bubo_session_seconds_count 1\n",
		"bubo_cli_commands_total{command=\"list\"} 2\n",
		"bubo_cli_commands_total{command=\"stats\"} 1\n",
		"bubo_session_cap 4\n",
		"bubo_drains_total 1\n",
		"bubo_children_rss_bytes 314572800\n",
		"# TYPE bubo_uptime_seconds gauge\nbubo_uptime_seconds ",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("exposition lacks %q\n%s", want, out)
		}
	}
	if m.active() != 1 {
		t.Fatalf("active %d", m.active())
	}
}

func TestMetricsLabelEscapingAndUnknownCommand(t *testing.T) {
	m := newMetrics()
	m.cliCommand(`we"ird\name`)
	m.cliCommand("")
	out := m.render(func() int64 { return 0 })
	if !strings.Contains(out, `bubo_cli_commands_total{command="we\"ird\\name"} 1`) {
		t.Errorf("label not escaped:\n%s", out)
	}
	if !strings.Contains(out, `bubo_cli_commands_total{command="(none)"} 1`) {
		t.Errorf("empty command not named:\n%s", out)
	}
}

func TestSummaryLine(t *testing.T) {
	m := newMetrics()
	m.setCap(4)
	m.sessionStarted()
	m.sessionStarted()
	m.sessionEnded(time.Second)
	got := m.summary(func() int64 { return 140 * 1024 * 1024 })
	if got != "sessions=1 peak=2 cap=4 children_rss_mb=140" {
		t.Fatalf("summary %q", got)
	}
}

func TestCompletionsAreCountedApart(t *testing.T) {
	m := newMetrics()
	m.completion()
	m.completion()
	if s := m.snapshot(); s.completions != 2 || len(s.cli) != 0 {
		t.Fatalf("completions %d, cli %v", s.completions, s.cli)
	}
	out := m.render(func() int64 { return 0 })
	if !strings.Contains(out, "bubo_completions_total 2\n") || strings.Contains(out, `command="__complete"`) {
		t.Fatalf("exposition:\n%s", out)
	}
}
