package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/llaoj/gcopy/internal/config"
	"github.com/llaoj/gcopy/internal/gcopy"
	"github.com/llaoj/gcopy/internal/server/auth"
)

func newStreamTestRouter() (*Server, *gin.Engine) {
	gin.SetMode(gin.TestMode)
	logger := newSilentLogger()
	s := &Server{
		wall:      NewWall(logger, 512*1024), // 512 KiB Wall cap to prove large streams take ~0 RAM
		notifier:  NewNotifier(),
		config:    &config.Config{InlineContentLimitMB: 1},
		log:       logger,
		tokenAuth: auth.NewTokenAuth(),
	}
	r := gin.New()
	v1 := r.Group("/api/v1")
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.GET("/clipboard/events", s.getClipboardEventsHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)
	v1.PUT("/clipboard", s.streamClipboardChunkHandler)
	v1.DELETE("/clipboard", s.deleteClipboardHandler)
	return s, r
}

func startInMemoryDownload(router http.Handler, ctx context.Context, target string, headers map[string]string) (*pipeReader, *streamingRecorder, <-chan struct{}) {
	req := httptest.NewRequest(http.MethodGet, target, nil).WithContext(ctx)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	pr, pw := newStreamingRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		router.ServeHTTP(pw, req)
		_ = pw.Close()
	}()
	return pr, pw, done
}

func TestStreamClipboardEndToEndAndZeroWallMemory(t *testing.T) {
	s, router := newStreamTestRouter()
	const token = "G8K2P9X4"

	// 1.5 MiB payload (> 1 MiB InlineContentLimitMB and > 512 KiB Wall maxBytes!)
	payload := make([]byte, 1536*1024)
	if _, err := rand.Read(payload); err != nil {
		t.Fatalf("rand.Read: %v", err)
	}

	listener, unsubscribe, ok := s.notifier.Subscribe(token)
	if !ok {
		t.Fatalf("subscribe failed")
	}
	defer unsubscribe()

	// 1. Sender registers streaming clipboard via POST with X-Stream: true and empty body.
	recOffer := httptest.NewRecorder()
	reqOffer := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", nil)
	reqOffer.Header.Set("Authorization", "Bearer "+token)
	reqOffer.Header.Set("Content-Type", "video/mp4")
	reqOffer.Header.Set(gcopy.HeaderType, gcopy.TypeFile)
	reqOffer.Header.Set(gcopy.HeaderFileName, "%E6%B5%8B%E8%AF%95%20video.mp4")
	reqOffer.Header.Set(gcopy.HeaderFileSize, strconv.Itoa(len(payload)))
	reqOffer.Header.Set(gcopy.HeaderStream, "true")
	router.ServeHTTP(recOffer, reqOffer)

	if recOffer.Code != http.StatusOK {
		t.Fatalf("offer status = %d, body = %s", recOffer.Code, recOffer.Body.String())
	}
	indexStr := recOffer.Header().Get(gcopy.HeaderIndex)
	if indexStr == "" {
		t.Fatalf("missing X-Index response header")
	}
	if s.wall.UsedBytes() > 1024 {
		t.Fatalf("Wall UsedBytes = %d, expected only tiny metadata overhead", s.wall.UsedBytes())
	}
	if got := s.wall.Get(token).MIMEType; got != "application/octet-stream" {
		t.Fatalf("stored stream MIME = %q, want application/octet-stream", got)
	}

	offerEvent := <-listener
	if !offerEvent.Stream || offerEvent.Type != gcopy.TypeFile || offerEvent.PullOffset != nil {
		t.Fatalf("unexpected offer SSE event: %+v", offerEvent)
	}

	// 2. Non-SSE fallback probe (GET with X-Index: 0) returns X-Stream: true and 0-byte body.
	recProbe := httptest.NewRecorder()
	reqProbe := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqProbe.Header.Set("Authorization", "Bearer "+token)
	reqProbe.Header.Set(gcopy.HeaderIndex, "0")
	router.ServeHTTP(recProbe, reqProbe)
	if recProbe.Code != http.StatusOK || recProbe.Header().Get(gcopy.HeaderStream) != "true" || recProbe.Body.Len() != 0 {
		t.Fatalf("unexpected probe response: code=%d stream=%q bodyLen=%d", recProbe.Code, recProbe.Header().Get(gcopy.HeaderStream), recProbe.Body.Len())
	}

	// 3. Receiver starts native streaming download via ?token= query auth.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	pr, pw, dlHandlerDone := startInMemoryDownload(router, ctx, "/api/v1/clipboard?token="+token, nil)

	downloadDone := make(chan []byte, 1)
	go func() {
		var buf bytes.Buffer
		tmp := make([]byte, 32*1024)
		for {
			n, err := pr.Read(tmp)
			if n > 0 {
				buf.Write(tmp[:n])
			}
			if err != nil {
				break
			}
		}
		downloadDone <- buf.Bytes()
	}()

	// Wait for SSE pullOffset = 0 event triggered by receiver's GET.
	select {
	case pullEvent := <-listener:
		if pullEvent.PullOffset == nil || *pullEvent.PullOffset != 0 {
			t.Fatalf("expected PullOffset=0, got %+v", pullEvent)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for pullOffset SSE")
	}

	// Reconnecting SSE delivers the pending pull offset in its initial snapshot,
	// so a lost pullOffset event heals on reconnect.
	if event := s.currentClipboardEvent(token); event.PullOffset == nil || *event.PullOffset != 0 {
		t.Fatalf("initial stream event PullOffset = %v, want 0", event.PullOffset)
	}

	if got := pw.Header().Get("Accept-Ranges"); got != "bytes" {
		t.Fatalf("Accept-Ranges = %q, want bytes", got)
	}
	if got := pw.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Fatalf("Content-Type = %q, want application/octet-stream", got)
	}
	if disp := pw.Header().Get("Content-Disposition"); !strings.Contains(disp, "filename*=UTF-8''") {
		t.Fatalf("Content-Disposition = %q, want RFC5987 filename*", disp)
	}

	// 4. Sender pushes 3 chunks of 512 KiB via PUT /api/v1/clipboard.
	const chunkSize = 512 * 1024
	for offset := 0; offset < len(payload); offset += chunkSize {
		end := offset + chunkSize
		if end > len(payload) {
			end = len(payload)
		}
		recPut := httptest.NewRecorder()
		reqPut := httptest.NewRequest(http.MethodPut, "/api/v1/clipboard", bytes.NewReader(payload[offset:end]))
		reqPut.Header.Set("Authorization", "Bearer "+token)
		reqPut.Header.Set(gcopy.HeaderIndex, indexStr)
		reqPut.Header.Set(gcopy.HeaderOffset, strconv.Itoa(offset))
		router.ServeHTTP(recPut, reqPut)

		if recPut.Code != http.StatusOK {
			t.Fatalf("PUT status = %d, want 200", recPut.Code)
		}
		if gotNext := recPut.Header().Get(gcopy.HeaderOffset); gotNext != strconv.Itoa(end) {
			t.Fatalf("X-Offset = %q, want %d", gotNext, end)
		}
	}

	<-dlHandlerDone
	received := <-downloadDone
	if !bytes.Equal(received, payload) {
		t.Fatalf("downloaded bytes mismatch (got %d bytes, want %d)", len(received), len(payload))
	}
}

func TestStreamRangeResumeAndMidChunkOffsetRecovery(t *testing.T) {
	s, router := newStreamTestRouter()
	const token = "M3T7V2N9"

	payload := bytes.Repeat([]byte("0123456789abcdef"), 8*1024) // 128 KiB
	listener, unsubscribe, _ := s.notifier.Subscribe(token)
	defer unsubscribe()

	// Offer stream
	recOffer := httptest.NewRecorder()
	reqOffer := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", nil)
	reqOffer.Header.Set("Authorization", "Bearer "+token)
	reqOffer.Header.Set(gcopy.HeaderType, gcopy.TypeFile)
	reqOffer.Header.Set(gcopy.HeaderFileName, "archive.bin")
	reqOffer.Header.Set(gcopy.HeaderFileSize, strconv.Itoa(len(payload)))
	reqOffer.Header.Set(gcopy.HeaderStream, "true")
	router.ServeHTTP(recOffer, reqOffer)
	indexStr := recOffer.Header().Get(gcopy.HeaderIndex)
	<-listener // consume offer event

	// Receiver starts first download, reads 40 KiB, then disconnects!
	ctx1, cancel1 := context.WithCancel(context.Background())
	pr1, pw1, dl1Done := startInMemoryDownload(router, ctx1, "/api/v1/clipboard?token="+token, nil)
	<-listener // pullOffset = 0
	etag := pw1.Header().Get("ETag")

	partialBuf := make([]byte, 40*1024)
	readFirstDone := make(chan struct{})
	go func() {
		_, _ = io.ReadFull(pr1, partialBuf)
		cancel1() // simulate receiver network drop after 40 KiB!
		close(readFirstDone)
	}()

	putChunk := func(offset int, body []byte) (int, string) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPut, "/api/v1/clipboard", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set(gcopy.HeaderIndex, indexStr)
		req.Header.Set(gcopy.HeaderOffset, strconv.Itoa(offset))
		router.ServeHTTP(rec, req)
		return rec.Code, rec.Header().Get(gcopy.HeaderOffset)
	}

	status, nextOff := putChunk(0, payload[:40*1024])
	if status != http.StatusOK || nextOff != strconv.Itoa(40*1024) {
		t.Fatalf("first chunk status=%d next=%q", status, nextOff)
	}
	<-readFirstDone
	<-dl1Done

	// Receiver reconnects with Range: bytes=40960- and If-Range: etag!
	resumeOffset := 40 * 1024
	ctx2, cancel2 := context.WithCancel(context.Background())
	defer cancel2()
	pr2, pw2, dl2Done := startInMemoryDownload(router, ctx2, "/api/v1/clipboard?token="+token, map[string]string{
		"Range":    "bytes=" + strconv.Itoa(resumeOffset) + "-",
		"If-Range": etag,
	})

	// Wait for SSE pullOffset = 40960
	select {
	case ev := <-listener:
		if ev.PullOffset == nil || *ev.PullOffset != int64(resumeOffset) {
			t.Fatalf("expected PullOffset=%d, got %+v", resumeOffset, ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for resume pullOffset")
	}

	if pw2.code != http.StatusPartialContent {
		t.Fatalf("resume status = %d, want 206", pw2.code)
	}

	restDone := make(chan []byte, 1)
	go func() {
		var buf bytes.Buffer
		tmp := make([]byte, 32*1024)
		for {
			n, err := pr2.Read(tmp)
			if n > 0 {
				buf.Write(tmp[:n])
			}
			if err != nil {
				break
			}
		}
		restDone <- buf.Bytes()
	}()

	// Simulate sender trying stale offset 0 -> server responds 409 with X-Offset: 40960!
	staleStatus, expectedHeader := putChunk(0, payload[:1024])
	if staleStatus != http.StatusConflict || expectedHeader != strconv.Itoa(resumeOffset) {
		t.Fatalf("stale PUT status=%d X-Offset=%q, want 409 and %d", staleStatus, expectedHeader, resumeOffset)
	}

	// Sender jumps to expectedOffset (40960) and sends the remaining 88 KiB.
	finalStatus, finalNext := putChunk(resumeOffset, payload[resumeOffset:])
	if finalStatus != http.StatusOK || finalNext != strconv.Itoa(len(payload)) {
		t.Fatalf("final PUT status=%d X-Offset=%q", finalStatus, finalNext)
	}

	<-dl2Done
	rest := <-restDone
	combined := append(partialBuf, rest...)
	if !bytes.Equal(combined, payload) {
		t.Fatalf("resumed file mismatch (got %d bytes, want %d)", len(combined), len(payload))
	}

	// Verify If-Range with wrong ETag returns 412 Precondition Failed.
	recBad := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard?token="+token, nil)
	reqBad.Header.Set("Range", "bytes=10-")
	reqBad.Header.Set("If-Range", `"999999"`)
	router.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusPreconditionFailed {
		t.Fatalf("bad If-Range status = %d, want 412", recBad.Code)
	}
}

func TestStreamDeleteAndLatestWinsSupersede(t *testing.T) {
	_, router := newStreamTestRouter()
	const token = "Z9Y8X7W6"

	// Offer stream
	recOffer := httptest.NewRecorder()
	reqOffer := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", nil)
	reqOffer.Header.Set("Authorization", "Bearer "+token)
	reqOffer.Header.Set(gcopy.HeaderType, gcopy.TypeFile)
	reqOffer.Header.Set(gcopy.HeaderFileName, "large.iso")
	reqOffer.Header.Set(gcopy.HeaderFileSize, "104857600")
	reqOffer.Header.Set(gcopy.HeaderStream, "true")
	router.ServeHTTP(recOffer, reqOffer)
	streamIndex := recOffer.Header().Get(gcopy.HeaderIndex)

	// Supersede with plain text -> PUT to old streamIndex must return 410 Gone!
	recText := httptest.NewRecorder()
	reqText := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("new text"))
	reqText.Header.Set("Authorization", "Bearer "+token)
	router.ServeHTTP(recText, reqText)
	textIndex := recText.Header().Get(gcopy.HeaderIndex)

	recPut := httptest.NewRecorder()
	reqPut := httptest.NewRequest(http.MethodPut, "/api/v1/clipboard", strings.NewReader("chunk"))
	reqPut.Header.Set("Authorization", "Bearer "+token)
	reqPut.Header.Set(gcopy.HeaderIndex, streamIndex)
	reqPut.Header.Set(gcopy.HeaderOffset, "0")
	router.ServeHTTP(recPut, reqPut)
	if recPut.Code != http.StatusGone {
		t.Fatalf("superseded PUT status = %d, want 410", recPut.Code)
	}

	// DELETE with matching X-Index clears the wall back to Index 0.
	recDel := httptest.NewRecorder()
	reqDel := httptest.NewRequest(http.MethodDelete, "/api/v1/clipboard", nil)
	reqDel.Header.Set("Authorization", "Bearer "+token)
	reqDel.Header.Set(gcopy.HeaderIndex, textIndex)
	router.ServeHTTP(recDel, reqDel)
	if recDel.Code != http.StatusOK {
		t.Fatalf("DELETE status = %d, want 200", recDel.Code)
	}

	recGet := httptest.NewRecorder()
	reqGet := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqGet.Header.Set("Authorization", "Bearer "+token)
	router.ServeHTTP(recGet, reqGet)
	if recGet.Header().Get(gcopy.HeaderIndex) != "0" {
		t.Fatalf("after DELETE X-Index = %q, want 0", recGet.Header().Get(gcopy.HeaderIndex))
	}
}
