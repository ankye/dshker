## Context

The workbench gateway is two nested servers: a local `http.Server` whose
`net.Listener` is `peer.Listener`, which pulls streams from `peer.Mux`. Every
browser request is one stream. `http.Server` treats any `Accept` error as fatal
for `Serve`, so `peer.Listener` deliberately absorbs session churn: it parks
until a replacement mux arrives instead of returning an error.

That absorption hid a second, per-stream failure class. `Mux.Accept` returned
`stream.err` for a stream that had been reset while queued, and the listener
treated that single-stream outcome as a session ending: `listener.mux = nil`.
The current mux was still connected, so no replacement ever arrived; the
listener stayed parked, the queued streams stayed unaccepted, and `admitOpen`
began refusing new streams once the queue reached `protocol.MaxStreams`.

## Goals / Non-Goals

Goals:

- One cancelled request must never cost the session its acceptor.
- A queued stream that ends must free its queue slot at once.
- The observable failure must be impossible to reintroduce silently: a test that
  fails on the previous code.

Non-goals:

- No change to frame format, window sizes, `MaxStreams`, timeouts, or the
  gateway's 70 s response-header budget.
- No new recovery trigger in the session manager: the acceptor's own contract is
  the fix, so no reconnect is needed to stay healthy.
- No attempt to keep a browser request alive across a real session loss; that
  case still fails and is still retried by the browser.

## Decisions

**The accept queue is a slice, not a channel.** A channel entry cannot be
withdrawn, so a reset stream would occupy a slot until accepted — and being
unaccepted is exactly the state in which it was reset. The queue is now
`pending []*Stream` guarded by `Mux.mu`, with `notify()` as the wakeup (already
used for writers), so `admit` can remove a retired stream under the same lock
that decides capacity.

**`Mux.Accept` skips retired streams instead of returning their error.** Accept
is a stream-source contract: it fails only when the source fails (context, mux
failure). A dead stream is not a dead source. Callers that need the per-stream
error are already reading the stream.

**`peer.Listener.Accept` keeps serving a mux whose `Err()` is nil.** Even with
the queue fix, the listener must not turn an unexpected per-stream error into a
parked listener. It now only clears `listener.mux` when the mux itself ended,
which is the condition `Replace` is meant to answer.

## Risks

- A caller relying on `Accept` surfacing a reset now waits for the next stream
  instead. In this repository the only callers are `http.Server` (via
  `peer.Listener`) and `ServeDirectoryStreams`; both want to keep serving, and
  neither inspects a per-stream error.
- Removing an entry from `pending` under `Mux.mu` touches the same lock the
  receive loop and writers already take; no new lock ordering is introduced.
- The rename from `accepted` to `pending` is internal; no test or package
  outside `internal/peer` referenced it.

## Migration

None. Sessions built by the previous core keep running; the failure they already
entered is cleared by the existing reconnect path. Both peers must run the fixed
core for the outage to stop recurring.

## Verification

- `go test ./internal/peer/` — full package.
- `go test ./internal/runtimebridge/ -run TestDirect...` — real P2P HTTP and
  WebSocket workbench traffic.
- `go test ./internal/peersession/` — session, promotion and recovery suites.
- The reproduction (`TestReproQueuedResetKillsAccept`, run against the stashed
  pre-change tree) failed with the listener returning
  `use of closed network connection` after the context deadline, i.e. parked
  forever; the same scenario passes with the change.
