## Why

A remote workbench tab can show a healthy connection — ICE connected, data
channel open, lease renewing, both peers reporting `ready` — while the page
loads nothing: `dshkerd` logs `proxy GET /: net/http: timeout awaiting response
headers` after the 70 s response-header timeout, then `proxy GET /:
p2p.stream_reset` within milliseconds for every later request.

The transport was never the problem. The peer's workbench gateway accepted one
stream, and that request was cancelled by the browser (a reload, an aborted
asset) while it was still queued for acceptance. `Mux.Accept` returned the
stream's own `p2p.stream_reset` error, and `peer.Listener.Accept` read any error
as "this session ended": it dropped the mux and waited for a replacement.
Nobody accepted the peer's streams from then on. The browser's requests queued in
the accept buffer, the queue filled to `MaxStreams`, and `admitOpen` answered
every further stream with RESET — a permanent, self-inflicted outage inside a
still-`connected` session that only a full reconnect cleared.

## What Changes

- Treat a stream that ends before acceptance as a retired stream, not as an
  accept failure: `Mux.Accept` skips it and keeps waiting.
- Hold the accept queue as a withdrawable collection so a reset/closed queued
  stream frees its slot immediately instead of counting against
  `protocol.MaxStreams` for the life of the session.
- Never detach a healthy mux in `peer.Listener.Accept`; only an ended mux may
  park the listener until the next session replaces it.
- Prove the contract with focused tests: a reset queued stream is skipped, the
  slot is reusable, the listener keeps serving, and the pre-change code
  reproduced the failure.

## Impact

- Affected specs: `remote-workbench-streams` (added).
- Affected code: `networking/internal/peer/streams.go`,
  `networking/internal/peer/conn.go`.
- Affected surface: remote workbench tabs served over a P2P pair, in both
  directions, on every platform running this core.
- No IPC, persisted record, protocol frame, or credential change: the mux and
  listener are internal. Existing sessions recover on the next reconnect, and
  the outage stops recurring once both peers run this core.
