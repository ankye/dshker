# A cancelled request could kill a connected workbench tunnel

Field report: the remote workbench tab opened at `http://127.0.0.1:55533/`
(Launcher gateway for pair `27155491a755`, the physical MacBook) showed a
connected session but no content. The page stayed empty, and reloading it never
helped. Both peers reported `pcState/iceState connected`, `dataChannelState
open`, and a lease renewing every 20 s, so every status surface said the
connection was fine.

## What the field data showed

Windows core (`~/.dshlauncher/core-data/core-diagnostics.log`):

```
21:39:53 core proxy GET /plugins/: context canceled
21:39:53 core proxy GET /assets/index-B-Ft6Qw2.css: context canceled
21:39:53 core proxy GET /assets/index-BeE8uOOg.js: context canceled
21:41:26 core proxy GET /assets/index-B-Ft6Qw2.css: net/http: timeout awaiting response headers
21:41:26 core proxy GET /assets/index-BeE8uOOg.js: net/http: timeout awaiting response headers
21:49:05 core proxy GET /: net/http: timeout awaiting response headers
...
22:11:35 core proxy GET /: p2p.stream_reset
```

- The session's `receive.lastDataChannelMessageAt` froze at `21:41:26` while STUN
  keep-alives (`lastRequestReceivedAt`) kept advancing: the transport was alive,
  the application traffic was not.
- On the Mac, `dshkerd` had **no** TCP connection to its own DSH web port (3088)
  during a 70 s request, and its local `curl http://127.0.0.1:3088/` answered
  `401` in 9 ms: the runtime was healthy, the proxy never asked it anything.
- 80 parallel requests reproduced the split: ~66 returned `502` in ~10 ms and
  ~14 hung. The fast ones logged `p2p.stream_reset`, i.e. the Mac's
  `admitOpen` was refusing streams because its accept queue was full.
- Only the browser gateway side opens a loopback TCP port, so `55533` was
  `OpenBrowserEndpoint`; the Mac served through `ServeTargetEndpoint`.

## Cause

`peer.Mux.Accept` returned a queued stream's own `p2p.stream_reset` error, and
`peer.Listener.Accept` treated **any** error as "this mux ended": it cleared
`listener.mux` and waited for a replacement. The mux was healthy, so no
replacement came. `http.Server` kept calling `Accept`, the listener answered
from no session, and each new request queued in the accept channel until
`protocol.MaxStreams` was reached; then `admitOpen` answered every stream with
RESET.

One browser cancel was enough. The reload at 21:39-21:40 aborted `/plugins/`,
the CSS and the JS, one aborted stream was still queued when its RESET arrived,
and the acceptor was gone from then on. The already-accepted JS response kept
streaming its 4.3 MB (which is why `bytesReceived` grew before it froze), while
everything issued afterwards was never served.

## Fix

- `networking/internal/peer/streams.go`: the accept queue is now
  `pending []*Stream` under `Mux.mu`; a stream reset before acceptance is
  withdrawn from the queue (freeing its slot) and `Mux.Accept` skips such
  entries instead of failing.
- `networking/internal/peer/conn.go`: `peer.Listener.Accept` only detaches a
  mux whose `Err()` is non-nil; a per-stream error no longer parks the listener.
- Tests: `streams_pending_test.go` covers the skip, the freed slot and the
  listener staying alive. A public-API reproduction (`six opens, reset the
first, then accept`) run against the stashed pre-change tree failed with the
  listener parked until its 20 s context deadline.

OpenSpec change: `repair-workbench-stream-acceptance`.

## Operator note

The running v0.1.102 binaries on both machines still contain the defect; an
affected tab recovers by reconnecting the pair (a new session replaces the
parked listener), and the outage stops recurring once both peers run the fixed
core.

## Verification

- `go test ./internal/peer/` — ok.
- `go test ./internal/runtimebridge/ -run TestDirect...` — ok (real Pion
  UDP/DTLS/SCTP HTTP and WebSocket traffic).
- `go test ./internal/peersession/` — ok.
- `go test ./internal/runtimebridge/` still fails `directory_test.go`
  (`resolve temp root: Access is denied.`) on the clean tree as well; that is
  the pre-existing Windows temp-directory ACL issue, unrelated to this change.
