package gcopy

import (
	"context"
	"errors"
	"io"
	"sync"
	"sync/atomic"
	"time"
)

const (
	StreamBufferSize = 32 * 1024
	StreamIdleTTL    = 10 * time.Minute
	// ChunkWaitTimeout is how long an active receiver waits for the next sender
	// chunk before the stream is closed. Keep it generous: some reverse proxies
	// buffer a whole request body before forwarding it, so a sender on a slow
	// uplink can be uploading while the server has not received any bytes yet.
	ChunkWaitTimeout = 2 * time.Minute
)

var (
	ErrStreamClosed   = errors.New("clipboard stream closed")
	ErrStreamReplaced = errors.New("download superseded by a newer request")
	ErrStreamTimeout  = errors.New("timed out waiting for sender chunk")
	ErrNoReceiver     = errors.New("no active download receiver")
	ErrOffsetMismatch = errors.New("chunk offset mismatch")
)

var streamBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, StreamBufferSize)
		return &buf
	},
}

// ClipboardStream coordinates zero-memory streaming relay between an online
// sender (PUT chunks) and an active receiver (GET download with Range resume).
type ClipboardStream struct {
	mu           sync.Mutex
	lastActivity time.Time
	closed       bool
	active       *StreamSession
}

type StreamSession struct {
	expectedNext int64
	endOffset    int64
	writing      bool
	pipeReader   *io.PipeReader
	pipeWriter   *io.PipeWriter
	activityCh   chan struct{}
	closed       atomic.Bool
}

func NewClipboardStream() *ClipboardStream {
	return &ClipboardStream{
		lastActivity: time.Now(),
	}
}

// PullOffset reports the offset the active receiver is waiting for, and whether
// a download session is currently open. The SSE initial snapshot uses it so a
// sender can resume after reconnecting.
func (s *ClipboardStream) PullOffset() (int64, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.active == nil || s.active.closed.Load() {
		return 0, false
	}
	return s.active.expectedNext, true
}

func (s *ClipboardStream) IsExpired(idleTTL time.Duration) bool {
	if idleTTL <= 0 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return true
	}
	if s.active != nil && !s.active.closed.Load() {
		return false
	}
	return time.Since(s.lastActivity) > idleTTL
}

// Close aborts any active download session and marks the stream closed.
func (s *ClipboardStream) Close() {
	s.mu.Lock()
	s.closed = true
	active := s.active
	s.active = nil
	s.mu.Unlock()

	if active != nil {
		active.closeWithError(ErrStreamClosed)
	}
}

func (sess *StreamSession) touch() {
	select {
	case sess.activityCh <- struct{}{}:
	default:
	}
}

func (sess *StreamSession) closeWithError(err error) {
	if sess.closed.CompareAndSwap(false, true) {
		_ = sess.pipeWriter.CloseWithError(err)
		_ = sess.pipeReader.CloseWithError(err)
	}
}

// StartDownload opens a new streaming download session for [start, end]
// (inclusive), replacing any previous session (e.g. on Range reconnect).
func (s *ClipboardStream) StartDownload(start, end int64) (*StreamSession, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, ErrStreamClosed
	}
	prev := s.active
	pr, pw := io.Pipe()
	sess := &StreamSession{
		expectedNext: start,
		endOffset:    end + 1,
		pipeReader:   pr,
		pipeWriter:   pw,
		activityCh:   make(chan struct{}, 1),
	}
	s.active = sess
	s.lastActivity = time.Now()
	s.mu.Unlock()

	if prev != nil {
		prev.closeWithError(ErrStreamReplaced)
	}
	return sess, nil
}

// CopyToWriter streams bytes from the session pipe to w, flushing every chunk
// and enforcing ChunkWaitTimeout if the sender stalls completely.
func (s *ClipboardStream) CopyToWriter(ctx context.Context, sess *StreamSession, w io.Writer, flush func()) error {
	doneCh := make(chan struct{})
	defer func() {
		close(doneCh)
		sess.closeWithError(context.Canceled)
		s.mu.Lock()
		if s.active == sess {
			s.active = nil
		}
		s.lastActivity = time.Now()
		s.mu.Unlock()
	}()

	go func() {
		timer := time.NewTimer(ChunkWaitTimeout)
		defer timer.Stop()
		for {
			select {
			case <-doneCh:
				return
			case <-ctx.Done():
				sess.closeWithError(ctx.Err())
				return
			case <-sess.activityCh:
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				timer.Reset(ChunkWaitTimeout)
			case <-timer.C:
				sess.closeWithError(ErrStreamTimeout)
				return
			}
		}
	}()

	bufPtr := streamBufPool.Get().(*[]byte)
	buf := *bufPtr
	defer streamBufPool.Put(bufPtr)

	for {
		nr, rerr := sess.pipeReader.Read(buf)
		if nr > 0 {
			if _, werr := w.Write(buf[:nr]); werr != nil {
				return werr
			}
			if flush != nil {
				flush()
			}
		}
		if rerr != nil {
			if errors.Is(rerr, io.EOF) {
				return nil
			}
			return rerr
		}
	}
}

// WriteChunk relays a sender's chunk starting at offset directly into the
// active receiver's pipe without buffering the chunk in memory.
// Returns the updated expectedNext offset (or -1 if no receiver is active).
func (s *ClipboardStream) WriteChunk(offset int64, r io.Reader) (int64, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return 0, ErrStreamClosed
	}
	sess := s.active
	if sess == nil || sess.closed.Load() {
		s.mu.Unlock()
		return -1, ErrNoReceiver
	}
	if sess.writing || offset != sess.expectedNext {
		expected := sess.expectedNext
		s.mu.Unlock()
		return expected, ErrOffsetMismatch
	}
	sess.writing = true
	remaining := sess.endOffset - sess.expectedNext
	s.lastActivity = time.Now()
	s.mu.Unlock()

	bufPtr := streamBufPool.Get().(*[]byte)
	buf := *bufPtr
	defer streamBufPool.Put(bufPtr)

	var written int64
	var copyErr error
	for written < remaining {
		toRead := len(buf)
		if rem := remaining - written; rem < int64(toRead) {
			toRead = int(rem)
		}
		nr, rerr := r.Read(buf[:toRead])
		if nr > 0 {
			sess.touch()
			nw, werr := sess.pipeWriter.Write(buf[:nr])
			if nw > 0 {
				written += int64(nw)
				s.mu.Lock()
				sess.expectedNext += int64(nw)
				s.lastActivity = time.Now()
				s.mu.Unlock()
				sess.touch()
			}
			if werr != nil {
				copyErr = werr
				break
			}
		}
		if rerr != nil {
			if !errors.Is(rerr, io.EOF) {
				copyErr = rerr
			}
			break
		}
	}

	s.mu.Lock()
	sess.writing = false
	nextOffset := sess.expectedNext
	completed := copyErr == nil && nextOffset >= sess.endOffset
	if completed && s.active == sess {
		s.active = nil
	}
	currentActive := s.active
	s.lastActivity = time.Now()
	s.mu.Unlock()

	if completed {
		_ = sess.pipeWriter.Close()
		return nextOffset, nil
	}

	if copyErr != nil {
		if currentActive == nil {
			return -1, ErrNoReceiver
		}
		if currentActive != sess {
			s.mu.Lock()
			newExpected := currentActive.expectedNext
			s.mu.Unlock()
			return newExpected, ErrOffsetMismatch
		}
		return nextOffset, copyErr
	}

	return nextOffset, nil
}
