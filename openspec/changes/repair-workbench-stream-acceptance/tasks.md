## 1. Stream acceptance

- [x] 1.1 Core stream owner: hold admitted-but-unaccepted streams in a withdrawable queue and remove a stream from it when it is reset or closed before acceptance.
- [x] 1.2 Core stream owner: make `Mux.Accept` skip retired streams and fail only for context or mux-level failures; keep the `MaxStreams` capacity check on live queued streams.
- [x] 1.3 Core listener owner: stop detaching a mux whose `Err()` is nil in `peer.Listener.Accept`; the listener keeps accepting from the same session.

## 2. Verification

- [x] 2.1 Prove a queued reset is skipped and the next live stream is accepted (`TestMuxQueuedResetIsSkippedInsteadOfFailingAccept`).
- [x] 2.2 Prove a withdrawn queued stream frees its slot so the mux admits a replacement and never returns RESET for it (`TestMuxWithdrawnQueuedStreamFreesItsSlot`).
- [x] 2.3 Prove the listener keeps accepting after a cancelled request (`TestListenerKeepsAcceptingAfterQueuedReset`).
- [x] 2.4 Reproduce the defect on the pre-change tree with a public-API test; the listener parked until its context deadline instead of accepting queued streams.
- [x] 2.5 Run the peer, runtimebridge (direct P2P HTTP/WebSocket) and peersession suites.
- [ ] 2.6 Rebuild `dshkerd` for both hosts and confirm a workbench tab reloads repeatedly (asset cancels included) without losing content, then keep the tab open across a session rebuild.

## 3. Handoff

- [ ] 3.1 Ship the core with the next Launcher release and state in both Release languages that a remote workbench no longer goes blank after a cancelled request.
- [ ] 3.2 Record the field symptom-to-cause chain in `.agents/notes/` so the next "connected but empty" report is not re-diagnosed from scratch.
