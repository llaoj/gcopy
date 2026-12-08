package server

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/llaoj/gcopy/internal/config"
	"github.com/llaoj/gcopy/internal/gcopy"
)

func newFrontendTestRouter(assetFS fstest.MapFS) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	s := &Server{}
	r.NoRoute(s.frontendHandler(assetFS))
	return r
}

func TestFrontendHandlerServesTrailingSlashPages(t *testing.T) {
	assetFS := fstest.MapFS{
		"index.html":            {Data: []byte("<html>root</html>")},
		"user/token/index.html": {Data: []byte("<html>token</html>")},
		"user/token/index.txt":  {Data: []byte("rsc payload")},
		"_next/static/app.js":   {Data: []byte("console.log(1)")},
		"manifest.json":         {Data: []byte(`{"name":"GCopy"}`)},
		"sw.js":                 {Data: []byte("// sw")},
		"apple-touch-icon.png":  {Data: []byte("png")},
	}
	r := newFrontendTestRouter(assetFS)

	tests := []struct {
		path   string
		status int
		body   string
	}{
		{"/", http.StatusOK, "<html>root</html>"},
		{"/user/token/", http.StatusOK, "<html>token</html>"},
		{"/user/token/?token=abc", http.StatusOK, "<html>token</html>"},
		{"/user/token/index.html", http.StatusMovedPermanently, ""},
		{"/user/token/index.txt", http.StatusOK, "rsc payload"},
		{"/_next/static/app.js", http.StatusOK, "console.log(1)"},
		{"/manifest.json", http.StatusOK, `{"name":"GCopy"}`},
		{"/sw.js", http.StatusOK, "// sw"},
		{"/apple-touch-icon.png", http.StatusOK, "png"},
		{"/nope/", http.StatusNotFound, ""},
		{"/nope", http.StatusNotFound, ""},
	}

	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, tt.path, nil)
			r.ServeHTTP(w, req)

			if w.Code != tt.status {
				t.Fatalf("status = %d, want %d", w.Code, tt.status)
			}
			if tt.body != "" && w.Body.String() != tt.body {
				t.Fatalf("body = %q, want %q", w.Body.String(), tt.body)
			}
		})
	}
}

func TestFrontendHandlerRedirectsDirWithoutSlash(t *testing.T) {
	assetFS := fstest.MapFS{
		"index.html":            {Data: []byte("<html>root</html>")},
		"user/token/index.html": {Data: []byte("<html>token</html>")},
	}
	r := newFrontendTestRouter(assetFS)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/user/token", nil)
	r.ServeHTTP(w, req)

	if w.Code != http.StatusMovedPermanently {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusMovedPermanently)
	}
	if loc := w.Header().Get("Location"); loc != "token/" {
		t.Fatalf("Location = %q, want %q", loc, "token/")
	}
}

func TestBearerTokenCurlPushAndPull(t *testing.T) {
	gin.SetMode(gin.TestMode)

	logger := newSilentLogger()
	s := &Server{
		wall:   NewWall(logger, 0),
		config: &config.Config{InlineContentLimitMB: 1},
		log:    logger,
	}

	r := gin.New()
	v1 := r.Group("/api/v1")
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	// 1. Invalid Bearer token is rejected with 401.
	wBad := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqBad.Header.Set("Authorization", "Bearer bad!")
	r.ServeHTTP(wBad, reqBad)
	if wBad.Code != http.StatusUnauthorized {
		t.Fatalf("invalid bearer status = %d, want 401", wBad.Code)
	}

	// 2. Push plain text via curl-like request (no X-Type, default form Content-Type).
	wPush := httptest.NewRecorder()
	reqPush := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("hello from ssh"))
	reqPush.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqPush.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	reqPush.Header.Set("User-Agent", "curl/8.7.1")
	r.ServeHTTP(wPush, reqPush)
	if wPush.Code != http.StatusOK {
		t.Fatalf("push status = %d, body = %s", wPush.Code, wPush.Body.String())
	}
	pushedIndex, err := strconv.ParseInt(wPush.Header().Get(gcopy.HeaderIndex), 10, 64)
	if err != nil || pushedIndex <= 0 {
		t.Fatalf("X-Index = %q, expected positive Unix-ms integer", wPush.Header().Get(gcopy.HeaderIndex))
	}

	// 3. Pull back via Bearer token and verify inferred type, MIME, and clientName.
	wPull := httptest.NewRecorder()
	reqPull := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqPull.Header.Set("Authorization", "Bearer G8K2P9X4")
	r.ServeHTTP(wPull, reqPull)
	if wPull.Code != http.StatusOK {
		t.Fatalf("pull status = %d, want 200", wPull.Code)
	}
	if got := wPull.Body.String(); got != "hello from ssh" {
		t.Fatalf("pull body = %q, want %q", got, "hello from ssh")
	}
	if got := wPull.Header().Get("X-Type"); got != gcopy.TypeText {
		t.Fatalf("X-Type = %q, want %q", got, gcopy.TypeText)
	}
	if got := wPull.Header().Get("X-ClientName"); got != "curl" {
		t.Fatalf("X-ClientName = %q, want %q", got, "curl")
	}
	if !strings.HasPrefix(wPull.Header().Get("Content-Type"), "text/plain") {
		t.Fatalf("Content-Type = %q, want text/plain*", wPull.Header().Get("Content-Type"))
	}

	// 4. Push named file without explicit X-Type infers TypeFile.
	wFile := httptest.NewRecorder()
	reqFile := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", bytes.NewReader([]byte{0x50, 0x4b}))
	reqFile.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqFile.Header.Set(gcopy.HeaderFileName, "archive.zip")
	r.ServeHTTP(wFile, reqFile)
	if wFile.Code != http.StatusOK {
		t.Fatalf("file push status = %d, body = %s", wFile.Code, wFile.Body.String())
	}
	clipboard := s.wall.Get("G8K2P9X4")
	if clipboard == nil || clipboard.Type != gcopy.TypeFile || clipboard.FileName != "archive.zip" {
		t.Fatalf("unexpected file clipboard: %+v", clipboard)
	}

	// 5. Simulate iOS Shortcuts PNG upload (Content-Type: image/png, no X-Type).
	wImg := httptest.NewRecorder()
	reqImg := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", bytes.NewReader([]byte{0x89, 0x50, 0x4e, 0x47}))
	reqImg.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqImg.Header.Set("Content-Type", "image/png")
	reqImg.Header.Set("User-Agent", "BackgroundShortcutRunner/2302.0.4 CFNetwork/1496.0.7 Darwin/23.5.0")
	r.ServeHTTP(wImg, reqImg)
	if wImg.Code != http.StatusOK {
		t.Fatalf("iOS Shortcuts image push status = %d, body = %s", wImg.Code, wImg.Body.String())
	}
	imageClipboard := s.wall.Get("G8K2P9X4")
	if imageClipboard == nil || imageClipboard.Type != gcopy.TypeScreenshot || imageClipboard.MIMEType != "image/png" {
		t.Fatalf("unexpected iOS Shortcuts image clipboard: %+v", imageClipboard)
	}
}

func TestSystemInfoHandler(t *testing.T) {
	gin.SetMode(gin.TestMode)
	s := &Server{config: &config.Config{InlineContentLimitMB: 25}}
	router := gin.New()
	router.GET("/api/v1/systeminfo", s.getSystemInfoHandler)

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/systeminfo", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var info struct {
		Time                 string `json:"time"`
		InlineContentLimitMB int    `json:"inlineContentLimitMB"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("decode systeminfo: %v", err)
	}
	if info.InlineContentLimitMB != 25 || info.Time == "" {
		t.Fatalf("unexpected systeminfo: %+v", info)
	}
}

func TestClipboardEdgeCasesAndConcurrency(t *testing.T) {
	gin.SetMode(gin.TestMode)
	logger := newSilentLogger()
	s := &Server{
		wall:     NewWall(logger, 0),
		notifier: NewNotifier(),
		config:   &config.Config{InlineContentLimitMB: 1}, // 1 MiB cap
		log:      logger,
	}

	router := gin.New()
	v1 := router.Group("/api/v1")
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	// 1. Empty wall returns X-Index: 0 and empty body.
	recEmpty := httptest.NewRecorder()
	reqEmpty := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqEmpty.Header.Set("Authorization", "Bearer G8K2P9X4")
	router.ServeHTTP(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusOK || recEmpty.Header().Get(gcopy.HeaderIndex) != "0" || recEmpty.Body.Len() != 0 {
		t.Fatalf("empty pull: code=%d index=%q len=%d", recEmpty.Code, recEmpty.Header().Get(gcopy.HeaderIndex), recEmpty.Body.Len())
	}

	// 2. Reject invalid X-Type (400) and file without X-FileName (400).
	recBadType := httptest.NewRecorder()
	reqBadType := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("data"))
	reqBadType.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqBadType.Header.Set(gcopy.HeaderType, "video")
	router.ServeHTTP(recBadType, reqBadType)
	if recBadType.Code != http.StatusBadRequest {
		t.Fatalf("invalid X-Type status = %d, want 400", recBadType.Code)
	}

	recMissingFileName := httptest.NewRecorder()
	reqMissingFileName := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("data"))
	reqMissingFileName.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqMissingFileName.Header.Set(gcopy.HeaderType, gcopy.TypeFile)
	router.ServeHTTP(recMissingFileName, reqMissingFileName)
	if recMissingFileName.Code != http.StatusBadRequest {
		t.Fatalf("missing X-FileName status = %d, want 400", recMissingFileName.Code)
	}

	// 3. Accept payloads that only exceed InlineContentLimitMB (1 MiB) by the
	// encryption envelope allowance, then reject anything beyond it with 413.
	withEnvelope := bytes.Repeat([]byte("a"), 1024*1024+maxEnvelopeOverheadBytes)
	recWithEnvelope := httptest.NewRecorder()
	reqWithEnvelope := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", bytes.NewReader(withEnvelope))
	reqWithEnvelope.Header.Set("Authorization", "Bearer G8K2P9X4")
	router.ServeHTTP(recWithEnvelope, reqWithEnvelope)
	if recWithEnvelope.Code != http.StatusOK {
		t.Fatalf("envelope-overhead payload status = %d, want 200", recWithEnvelope.Code)
	}

	oversized := bytes.Repeat([]byte("a"), 1024*1024+maxEnvelopeOverheadBytes+1)
	recTooLarge := httptest.NewRecorder()
	reqTooLarge := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", bytes.NewReader(oversized))
	reqTooLarge.Header.Set("Authorization", "Bearer G8K2P9X4")
	router.ServeHTTP(recTooLarge, reqTooLarge)
	if recTooLarge.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized status = %d, want 413", recTooLarge.Code)
	}

	// 4. Upload a file, verify Content-Disposition on pull, and verify X-Index short-circuit.
	recFilePush := httptest.NewRecorder()
	reqFilePush := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("pdf-bytes"))
	reqFilePush.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqFilePush.Header.Set(gcopy.HeaderType, gcopy.TypeFile)
	reqFilePush.Header.Set(gcopy.HeaderFileName, "report.pdf")
	router.ServeHTTP(recFilePush, reqFilePush)
	if recFilePush.Code != http.StatusOK {
		t.Fatalf("file push status = %d", recFilePush.Code)
	}

	fileIndex := recFilePush.Header().Get(gcopy.HeaderIndex)
	if fileIndex == "" || fileIndex == "0" {
		t.Fatalf("expected non-zero X-Index on file push, got %q", fileIndex)
	}

	recFilePull := httptest.NewRecorder()
	reqFilePull := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqFilePull.Header.Set("Authorization", "Bearer G8K2P9X4")
	router.ServeHTTP(recFilePull, reqFilePull)
	if got := recFilePull.Header().Get("Content-Disposition"); got != `attachment; filename="report.pdf"; filename*=UTF-8''report.pdf` {
		t.Fatalf("Content-Disposition = %q", got)
	}

	recUpToDate := httptest.NewRecorder()
	reqUpToDate := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqUpToDate.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqUpToDate.Header.Set(gcopy.HeaderIndex, fileIndex)
	router.ServeHTTP(recUpToDate, reqUpToDate)
	if recUpToDate.Code != http.StatusOK || recUpToDate.Body.Len() != 0 || recUpToDate.Header().Get(gcopy.HeaderIndex) != fileIndex {
		t.Fatalf("up-to-date pull should return empty body with X-Index=%s, got code=%d len=%d", fileIndex, recUpToDate.Code, recUpToDate.Body.Len())
	}

	// 5. Concurrent uploads within the same millisecond serialize Index strictly without collision.
	const workers = 10
	var (
		wg          sync.WaitGroup
		indicesMu   sync.Mutex
		seenIndices = make(map[int64]struct{}, workers)
		maxAssigned int64
	)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("concurrent"))
			req.Header.Set("Authorization", "Bearer G8K2P9X4")
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("concurrent push status = %d", rec.Code)
				return
			}
			idx, err := strconv.ParseInt(rec.Header().Get(gcopy.HeaderIndex), 10, 64)
			if err != nil || idx <= 0 {
				t.Errorf("invalid concurrent X-Index %q: %v", rec.Header().Get(gcopy.HeaderIndex), err)
				return
			}
			indicesMu.Lock()
			seenIndices[idx] = struct{}{}
			if idx > maxAssigned {
				maxAssigned = idx
			}
			indicesMu.Unlock()
		}()
	}
	wg.Wait()

	if len(seenIndices) != workers {
		t.Fatalf("expected %d unique X-Index values across concurrent uploads, got %d", workers, len(seenIndices))
	}
	if latest := s.wall.Get("G8K2P9X4"); latest == nil || latest.Index != maxAssigned {
		t.Fatalf("expected final Index=%d after concurrent uploads, got %+v", maxAssigned, latest)
	}
}

func TestClipboardIndexNeverCollidesAcrossServerRestartOrExpiry(t *testing.T) {
	gin.SetMode(gin.TestMode)
	logger := newSilentLogger()

	newRouter := func() *gin.Engine {
		srv := &Server{
			wall:     NewWall(logger, 0),
			notifier: NewNotifier(),
			config:   &config.Config{InlineContentLimitMB: 1},
			log:      logger,
		}
		r := gin.New()
		v1 := r.Group("/api/v1")
		v1.Use(srv.verifyAuthMiddleware)
		v1.GET("/clipboard", srv.getClipboardHandler)
		v1.POST("/clipboard", srv.updateClipboardHandler)
		return r
	}

	// 1. Before restart: Device A uploads and Device B syncs, caching oldIndex in localStorage.
	routerBeforeRestart := newRouter()
	recPush1 := httptest.NewRecorder()
	reqPush1 := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("before-restart"))
	reqPush1.Header.Set("Authorization", "Bearer G8K2P9X4")
	routerBeforeRestart.ServeHTTP(recPush1, reqPush1)
	oldIndex := recPush1.Header().Get(gcopy.HeaderIndex)

	time.Sleep(2 * time.Millisecond)

	// 2. Server restarts (fresh in-memory Wall): Device A uploads a new screenshot.
	routerAfterRestart := newRouter()
	recPush2 := httptest.NewRecorder()
	reqPush2 := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("feishu-screenshot-after-restart"))
	reqPush2.Header.Set("Authorization", "Bearer G8K2P9X4")
	routerAfterRestart.ServeHTTP(recPush2, reqPush2)
	newIndex := recPush2.Header().Get(gcopy.HeaderIndex)

	if newIndex == oldIndex {
		t.Fatalf("post-restart X-Index %q collided with pre-restart X-Index %q", newIndex, oldIndex)
	}

	// 3. Device B sends its cached pre-restart X-Index and MUST receive the new payload (never falsely "up to date").
	recPull := httptest.NewRecorder()
	reqPull := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqPull.Header.Set("Authorization", "Bearer G8K2P9X4")
	reqPull.Header.Set(gcopy.HeaderIndex, oldIndex)
	routerAfterRestart.ServeHTTP(recPull, reqPull)
	if recPull.Body.String() != "feishu-screenshot-after-restart" {
		t.Fatalf("expected post-restart payload to be delivered, got %q", recPull.Body.String())
	}

	// 4. Even if the system clock steps backward within a session, nextClipboardIndex stays strictly greater.
	frozen := time.UnixMilli(1764330000000)
	prev := &gcopy.Clipboard{Index: 1764330000050}
	if got := nextClipboardIndex(prev, frozen); got != 1764330000051 {
		t.Fatalf("nextClipboardIndex = %d, want 1764330000051", got)
	}
}

func TestParseClientName(t *testing.T) {
	longAgent := strings.Repeat("CustomAutomationClient", 3) + "/1.0"
	if got := parseClientName(longAgent); len(got) != 32 {
		t.Fatalf("expected long client name truncated to 32 chars, got len=%d (%q)", len(got), got)
	}
	if got := parseClientName("curl/8.7.1"); got != "curl" {
		t.Fatalf("parseClientName(curl) = %q, want curl", got)
	}
	if got := parseClientName(""); got != "" {
		t.Fatalf("parseClientName(empty) = %q, want empty", got)
	}
	browserUA := "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
	if got := parseClientName(browserUA); !strings.Contains(got, "Chrome") {
		t.Fatalf("parseClientName(Chrome UA) = %q, expected to contain Chrome", got)
	}
}

func TestSecurityAndCacheMiddlewares(t *testing.T) {
	gin.SetMode(gin.TestMode)
	s := &Server{}
	router := gin.New()
	router.Use(s.securityHeadersMiddleware())
	router.Use(s.cacheMiddleware())
	router.GET("/_next/static/chunk.js", func(c *gin.Context) { c.String(http.StatusOK, "js") })
	router.GET("/", func(c *gin.Context) { c.String(http.StatusOK, "html") })

	// Plain HTTP: nosniff set, HSTS omitted, non-static route gets no-cache.
	recHTTP := httptest.NewRecorder()
	router.ServeHTTP(recHTTP, httptest.NewRequest(http.MethodGet, "/", nil))
	if recHTTP.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing X-Content-Type-Options: nosniff")
	}
	if recHTTP.Header().Get("Strict-Transport-Security") != "" {
		t.Fatal("HSTS should not be set over plain HTTP")
	}
	if recHTTP.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("Cache-Control = %q, want no-cache", recHTTP.Header().Get("Cache-Control"))
	}

	// HTTPS (direct TLS or X-Forwarded-Proto) + immutable static asset cache.
	recHTTPS := httptest.NewRecorder()
	reqHTTPS := httptest.NewRequest(http.MethodGet, "/_next/static/chunk.js", nil)
	reqHTTPS.TLS = &tls.ConnectionState{}
	router.ServeHTTP(recHTTPS, reqHTTPS)
	if !strings.Contains(recHTTPS.Header().Get("Strict-Transport-Security"), "max-age=31536000") {
		t.Fatalf("expected HSTS header on TLS request, got %q", recHTTPS.Header().Get("Strict-Transport-Security"))
	}
	if recHTTPS.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Fatalf("static Cache-Control = %q", recHTTPS.Header().Get("Cache-Control"))
	}
}

func TestClipboardContentTypeIsNotClientControlled(t *testing.T) {
	gin.SetMode(gin.TestMode)
	logger := newSilentLogger()
	s := &Server{
		wall:   NewWall(logger, 0),
		config: &config.Config{InlineContentLimitMB: 1},
		log:    logger,
	}

	r := gin.New()
	r.Use(s.securityHeadersMiddleware())
	v1 := r.Group("/api/v1")
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	push := func(body string, headers map[string]string) {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer G8K2P9X4")
		for key, value := range headers {
			req.Header.Set(key, value)
		}
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("push status = %d, body = %s", rec.Code, rec.Body.String())
		}
	}

	pull := func() *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
		req.Header.Set("Authorization", "Bearer G8K2P9X4")
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("pull status = %d, want 200", rec.Code)
		}
		return rec
	}

	t.Run("html stored as text is served as inert plain text", func(t *testing.T) {
		push(`<script>alert(document.domain)</script>`, map[string]string{
			"Content-Type":   "text/html",
			gcopy.HeaderType: gcopy.TypeText,
		})
		rec := pull()
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/plain") {
			t.Fatalf("Content-Type = %q, want text/plain*", got)
		}
		if got := rec.Header().Get("Content-Disposition"); got != "" {
			t.Fatalf("Content-Disposition = %q, want inline text", got)
		}
		if got := rec.Header().Get("Content-Security-Policy"); !strings.Contains(got, "default-src 'none'") {
			t.Fatalf("Content-Security-Policy = %q, want default-src 'none'", got)
		}
		if got := rec.Body.String(); got != `<script>alert(document.domain)</script>` {
			t.Fatalf("body changed: %q", got)
		}
	})

	t.Run("html stored as screenshot is forced to download", func(t *testing.T) {
		push(`<script>alert(1)</script>`, map[string]string{
			"Content-Type":   "text/html",
			gcopy.HeaderType: gcopy.TypeScreenshot,
		})
		rec := pull()
		if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
			t.Fatalf("Content-Type = %q, want application/octet-stream", got)
		}
		if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment;") {
			t.Fatalf("Content-Disposition = %q, want attachment", got)
		}
	})

	t.Run("svg screenshot is forced to download", func(t *testing.T) {
		push(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`, map[string]string{
			"Content-Type":   "image/svg+xml",
			gcopy.HeaderType: gcopy.TypeScreenshot,
		})
		rec := pull()
		if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
			t.Fatalf("Content-Type = %q, want application/octet-stream", got)
		}
		if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment;") {
			t.Fatalf("Content-Disposition = %q, want attachment", got)
		}
	})

	t.Run("raster screenshot stays inline", func(t *testing.T) {
		push("\x89PNG\r\n", map[string]string{
			"Content-Type":   "image/png",
			gcopy.HeaderType: gcopy.TypeScreenshot,
		})
		rec := pull()
		if got := rec.Header().Get("Content-Type"); got != "image/png" {
			t.Fatalf("Content-Type = %q, want image/png", got)
		}
		if got := rec.Header().Get("Content-Disposition"); got != "" {
			t.Fatalf("Content-Disposition = %q, want inline image", got)
		}
	})

	t.Run("screenshot without a declared MIME defaults to png", func(t *testing.T) {
		for _, contentType := range []string{"", "application/x-www-form-urlencoded"} {
			push("\x89PNG\r\n", map[string]string{
				"Content-Type":   contentType,
				gcopy.HeaderType: gcopy.TypeScreenshot,
			})
			rec := pull()
			if got := rec.Header().Get("Content-Type"); got != "image/png" {
				t.Fatalf("Content-Type = %q with request Content-Type %q, want image/png", got, contentType)
			}
			if got := rec.Header().Get("Content-Disposition"); got != "" {
				t.Fatalf("Content-Disposition = %q, want inline image", got)
			}
		}
	})

	t.Run("file with quoted filename is escaped", func(t *testing.T) {
		push("pdf", map[string]string{
			"Content-Type":       "text/html",
			gcopy.HeaderType:     gcopy.TypeFile,
			gcopy.HeaderFileName: `evil"; filename="x.pdf`,
		})
		rec := pull()
		if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
			t.Fatalf("Content-Type = %q, want application/octet-stream", got)
		}
		disposition := rec.Header().Get("Content-Disposition")
		if !strings.HasPrefix(disposition, "attachment;") {
			t.Fatalf("Content-Disposition = %q, want attachment", disposition)
		}
		if strings.Contains(disposition, `evil";`) {
			t.Fatalf("Content-Disposition = %q, quoted filename was not escaped", disposition)
		}
		if !strings.Contains(disposition, `filename="evil_;`) {
			t.Fatalf("Content-Disposition = %q, want escaped ASCII filename", disposition)
		}
	})
}
