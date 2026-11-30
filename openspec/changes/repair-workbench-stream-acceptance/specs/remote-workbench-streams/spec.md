## Purpose

Keep a remote DSH workbench serving after an individual request is abandoned,
so a healthy P2P session is never mistaken for a dead one.

## ADDED Requirements

### Requirement: An abandoned stream does not end stream acceptance

A stream that ends before the local owner accepts it SHALL be retired without
ending acceptance for the session. The next stream the peer opens SHALL still be
accepted on the same session.

#### Scenario: A queued request is cancelled before it is accepted

- **WHEN** the peer resets a stream that is still waiting in the accept queue
- **THEN** acceptance continues, the retired stream is never returned to the
  caller, and the next stream from the peer is accepted on the same session

#### Scenario: Cancellation burst fills the accept queue

- **WHEN** many requests are cancelled while queued
- **THEN** each withdrawn stream frees its queue slot immediately, and the queue
  capacity limit counts only streams that can still be accepted

#### Scenario: Every queued stream is abandoned

- **WHEN** the peer abandons every stream waiting in the queue
- **THEN** the listener keeps waiting for the next stream instead of reporting a
  session failure or ending its serving loop

### Requirement: A healthy session is never detached by a per-stream failure

The listening side of a workbench SHALL only stop serving a session that has
itself ended. A per-stream outcome SHALL NOT park the listener while the session
is still connected.

#### Scenario: A workbench request fails without the session failing

- **WHEN** a request stream ends while the underlying mux is still healthy
- **THEN** the listener continues accepting from the same session and does not
  wait for a replacement session

#### Scenario: The session really ends

- **WHEN** the mux reports its own failure or the session is replaced
- **THEN** the listener waits for the replacement session and continues serving
  it, unchanged from the reconnect behavior

### Requirement: Remote workbench content survives request cancellation

An open remote workbench served over a P2P pair SHALL keep returning content
after the browser cancels a request, in both directions and on every supported
platform.

#### Scenario: Browser reload aborts in-flight assets

- **WHEN** the browser cancels in-flight asset requests during a reload
- **THEN** the reloaded page's own requests are served normally
- **AND** no request is answered with `p2p.stream_reset` because of the earlier
  cancellation

#### Scenario: The connection stays reported as connected

- **WHEN** the session remains connected and lease renewal succeeds after such a
  cancellation
- **THEN** the workbench keeps loading content, so a connected report and an
  empty page cannot coexist
