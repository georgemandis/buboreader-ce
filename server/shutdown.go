package main

import (
	"context"
	"time"
)

// sshStopWait is how long a shutdown waits for open connections to finish on
// their own. By now readers have been told and their sessions ended; what can
// remain is a command still running, or a connection a reader's shell keeps
// open between Tab presses (it has no session, and would otherwise hold the
// shutdown until the platform killed the process).
const sshStopWait = 10 * time.Second

// stopSSH shuts the SSH server down: gracefully for up to `wait`, then by
// closing whatever is still open. It reports whether it had to close anything,
// and an error only when even that failed.
func stopSSH(shutdown func(context.Context) error, closeAll func() error, wait time.Duration) (forced bool, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), wait)
	defer cancel()
	if shutdown(ctx) == nil {
		return false, nil
	}
	return true, closeAll()
}
