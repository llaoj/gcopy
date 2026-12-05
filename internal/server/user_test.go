package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/llaoj/gcopy/internal/config"
	"github.com/llaoj/gcopy/internal/server/auth"
)

func TestBearerTokenAuthFlow(t *testing.T) {
	gin.SetMode(gin.TestMode)

	logger := newSilentLogger()
	s := &Server{
		wall:      NewWall(logger, 0),
		notifier:  NewNotifier(),
		config:    &config.Config{InlineContentLimitMB: 1},
		log:       logger,
		tokenAuth: auth.NewTokenAuth(),
	}

	router := gin.New()
	v1 := router.Group("/api/v1")
	s.tokenAuth.RegisterRoutes(v1)
	v1.GET("/user", s.getUserHandler)
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	// 1. Unauthenticated /api/v1/user returns 200 with loggedIn=false (not 404).
	recAnon := httptest.NewRecorder()
	router.ServeHTTP(recAnon, httptest.NewRequest(http.MethodGet, "/api/v1/user", nil))
	if recAnon.Code != http.StatusOK {
		t.Fatalf("anonymous /user status = %d, want 200", recAnon.Code)
	}
	if cc := recAnon.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("anonymous /user Cache-Control = %q, want no-store", cc)
	}
	if vary := recAnon.Header().Get("Vary"); vary != "Authorization" {
		t.Fatalf("anonymous /user Vary = %q, want Authorization", vary)
	}
	var anonUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recAnon.Body.Bytes(), &anonUser); err != nil {
		t.Fatalf("decode /user: %v", err)
	}
	if anonUser.LoggedIn || anonUser.UserID != "" {
		t.Fatalf("unexpected anonymous /user payload: %+v", anonUser)
	}

	// 2. Unauthenticated /api/v1/clipboard is rejected with 401.
	recUnauth := httptest.NewRecorder()
	router.ServeHTTP(recUnauth, httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil))
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated /clipboard status = %d, want 401", recUnauth.Code)
	}

	// 3. Valid Authorization: Bearer <token> authenticates both /api/v1/user and /api/v1/clipboard.
	recUser := httptest.NewRecorder()
	reqUser := httptest.NewRequest(http.MethodGet, "/api/v1/user", nil)
	reqUser.Header.Set("Authorization", "Bearer M3T7V2N9")
	router.ServeHTTP(recUser, reqUser)
	if recUser.Code != http.StatusOK {
		t.Fatalf("bearer /user status = %d, want 200", recUser.Code)
	}
	var bearerUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recUser.Body.Bytes(), &bearerUser); err != nil {
		t.Fatalf("decode bearer /user: %v", err)
	}
	if !bearerUser.LoggedIn || bearerUser.UserID != "M3T7V2N9" {
		t.Fatalf("unexpected bearer /user payload: %+v", bearerUser)
	}

	recPush := httptest.NewRecorder()
	reqPush := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("bearer sync"))
	reqPush.Header.Set("Authorization", "Bearer M3T7V2N9")
	router.ServeHTTP(recPush, reqPush)
	if recPush.Code != http.StatusOK {
		t.Fatalf("bearer push status = %d, want 200", recPush.Code)
	}

	// 4. Invalid Bearer token reports loggedIn=false on /user and 401 on /clipboard.
	recInvalidUser := httptest.NewRecorder()
	reqInvalidUser := httptest.NewRequest(http.MethodGet, "/api/v1/user", nil)
	reqInvalidUser.Header.Set("Authorization", "Bearer invalid-token")
	router.ServeHTTP(recInvalidUser, reqInvalidUser)
	if recInvalidUser.Code != http.StatusOK {
		t.Fatalf("invalid bearer /user status = %d, want 200", recInvalidUser.Code)
	}
	var invalidUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recInvalidUser.Body.Bytes(), &invalidUser); err != nil {
		t.Fatalf("decode invalid bearer /user: %v", err)
	}
	if invalidUser.LoggedIn || invalidUser.UserID != "" {
		t.Fatalf("expected loggedIn=false for invalid bearer token, got %+v", invalidUser)
	}

	recInvalidClip := httptest.NewRecorder()
	reqInvalidClip := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	reqInvalidClip.Header.Set("Authorization", "Bearer invalid-token")
	router.ServeHTTP(recInvalidClip, reqInvalidClip)
	if recInvalidClip.Code != http.StatusUnauthorized {
		t.Fatalf("invalid bearer /clipboard status = %d, want 401", recInvalidClip.Code)
	}
}
