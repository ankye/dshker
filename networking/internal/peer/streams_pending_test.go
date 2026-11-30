package peer

import (
	"net"
	"testing"
	"time"

	"github.com/ankye/dshker/networking/internal/protocol"
)

// waitPeer polls until cond holds, so a test never depends on when the
// transport happens to deliver a frame.
func waitPeer(t *testing.T, cond func() bool, what string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func peerQueue(mux *Mux) (queued int, open int) {
	mux.mu.Lock()
	defer mux.mu.Unlock()
	return len(mux.pending), len(mux.streams)
}

// A stream the far side abandons before it is accepted must not surface from
// Accept as a session failure. Doing so detached the listening side of a
// workbench for the rest of the session: the peers still reported connected,
// every later request waited for a response that could never come, and the
// queue of unaccepted streams poisoned towards p2p.stream_reset.
func TestMuxQueuedResetIsSkippedInsteadOfFailingAccept(t *testing.T) {
	ctx, left, right := streamPair(t)
	abandoned, err := left.Open()
	if err != nil {
		t.Fatal(err)
	}
	waitPeer(t, func() bool { queued, _ := peerQueue(right); return queued == 1 }, "the stream to be queued")
	// The peer cancels the request while it still waits in the accept queue.
	if err := abandoned.Close(); err != nil {
		t.Fatal(err)
	}
	waitPeer(t, func() bool {
		queued, open := peerQueue(right)
		return queued == 0 && open == 0
	}, "the reset to withdraw the queued stream")

	// Accept must keep waiting for a real stream rather than report the reset.
	type result struct {
		stream *Stream
		err    error
	}
	accepted := make(chan result, 1)
	go func() {
		stream, err := right.Accept(ctx)
		accepted <- result{stream, err}
	}()
	select {
	case got := <-accepted:
		t.Fatalf("Accept returned %v/%v for a stream that was cancelled before it was accepted", got.stream, got.err)
	case <-time.After(150 * time.Millisecond):
	}
	live, err := left.Open()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-accepted:
		if got.err != nil || got.stream == nil || got.stream.ID() != live.ID() {
			t.Fatalf("Accept did not return the next live stream: %v, %v", got.stream, got.err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Accept never returned the next live stream")
	}
}

// The accept queue must count only live streams: a withdrawn entry that still
// occupied a slot would make the mux refuse a later stream with a RESET.
func TestMuxWithdrawnQueuedStreamFreesItsSlot(t *testing.T) {
	ctx, left, right := streamPair(t)
	opened := make([]*Stream, 0, protocol.MaxStreams)
	for range protocol.MaxStreams {
		stream, err := left.Open()
		if err != nil {
			t.Fatal(err)
		}
		opened = append(opened, stream)
	}
	waitPeer(t, func() bool { queued, _ := peerQueue(right); return queued == protocol.MaxStreams }, "the accept queue to fill")
	if err := opened[0].Close(); err != nil {
		t.Fatal(err)
	}
	waitPeer(t, func() bool {
		queued, open := peerQueue(right)
		return queued == protocol.MaxStreams-1 && open == protocol.MaxStreams-1
	}, "the withdrawn stream to free its slot")

	replacement, err := left.Open()
	if err != nil {
		t.Fatalf("opening after a withdrawal was refused locally: %v", err)
	}
	waitPeer(t, func() bool { queued, _ := peerQueue(right); return queued == protocol.MaxStreams }, "the replacement to be admitted")

	seen := map[uint32]bool{}
	for range protocol.MaxStreams {
		stream, err := right.Accept(ctx)
		if err != nil {
			t.Fatalf("Accept failed while draining live streams: %v", err)
		}
		if stream.ID() == opened[0].ID() {
			t.Fatal("Accept returned the stream that was reset before acceptance")
		}
		seen[stream.ID()] = true
	}
	if !seen[replacement.ID()] {
		t.Fatal("the replacement stream never reached the accept queue")
	}
}

// The listener must survive a stream that ends before acceptance, because an
// http.Server treats an Accept error as its own death.
func TestListenerKeepsAcceptingAfterQueuedReset(t *testing.T) {
	ctx, left, right := streamPair(t)
	listener := NewListener(ctx, right)
	defer listener.Close()

	abandoned, err := left.Open()
	if err != nil {
		t.Fatal(err)
	}
	waitPeer(t, func() bool { queued, _ := peerQueue(right); return queued == 1 }, "the stream to be queued")
	if err := abandoned.Close(); err != nil {
		t.Fatal(err)
	}
	waitPeer(t, func() bool {
		queued, open := peerQueue(right)
		return queued == 0 && open == 0
	}, "the reset to withdraw the queued stream")

	type result struct {
		conn net.Conn
		err  error
	}
	accepted := make(chan result, 1)
	go func() {
		conn, err := listener.Accept()
		accepted <- result{conn, err}
	}()
	select {
	case got := <-accepted:
		t.Fatalf("listener returned %v/%v after a single cancelled request", got.conn, got.err)
	case <-time.After(150 * time.Millisecond):
	}
	live, err := left.Open()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := live.Write(ctx, []byte("request")); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-accepted:
		if got.err != nil || got.conn == nil {
			t.Fatalf("listener stopped serving after a cancelled request: %v", got.err)
		}
		got.conn.Close()
	case <-time.After(10 * time.Second):
		t.Fatal("listener never accepted the live stream")
	}
}
