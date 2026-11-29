package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/sessions"
	"github.com/llaoj/gcopy/internal/config"
	"github.com/llaoj/gcopy/internal/server/auth"
)

func TestUserSessionLoginStatusAndLogoutFlow(t *testing.T) {
	gin.SetMode(gin.TestMode)

	logger := newSilentLogger()
	store := sessions.NewCookieStore([]byte("test-secret-key-16"))
	s := &Server{
		wall:         NewWall(logger, 0),
		notifier:     NewNotifier(),
		config:       &config.Config{MaxContentLength: 1},
		log:          logger,
		sessionStore: store,
		tokenAuth:    auth.NewTokenAuth(store),
	}

	router := gin.New()
	v1 := router.Group("/api/v1")
	s.tokenAuth.RegisterRoutes(v1)
	v1.GET("/user", s.getUserHandler)
	v1.GET("/user/logout", s.logoutHandler)
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	// 1. Unauthenticated /api/v1/user returns 200 with loggedIn=false (not 404).
	recAnon := httptest.NewRecorder()
	router.ServeHTTP(recAnon, httptest.NewRequest(http.MethodGet, "/api/v1/user", nil))
	if recAnon.Code != http.StatusOK {
		t.Fatalf("anonymous /user status = %d, want 200", recAnon.Code)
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

	// 3. Log in via token verify and capture session cookies.
	recLogin := httptest.NewRecorder()
	reqLogin := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/user/token/verify",
		strings.NewReader(`{"token":"G8K2P9X4"}`),
	)
	reqLogin.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recLogin, reqLogin)
	if recLogin.Code != http.StatusOK {
		t.Fatalf("login status = %d, body = %s", recLogin.Code, recLogin.Body.String())
	}
	cookies := recLogin.Result().Cookies()

	// 4. Authenticated /api/v1/user returns loggedIn=true and userId.
	recAuthed := httptest.NewRecorder()
	reqAuthed := httptest.NewRequest(http.MethodGet, "/api/v1/user", nil)
	for _, cookie := range cookies {
		reqAuthed.AddCookie(cookie)
	}
	router.ServeHTTP(recAuthed, reqAuthed)
	var authedUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recAuthed.Body.Bytes(), &authedUser); err != nil {
		t.Fatalf("decode authed /user: %v", err)
	}
	if !authedUser.LoggedIn || authedUser.UserID != "G8K2P9X4" {
		t.Fatalf("unexpected authed /user payload: %+v", authedUser)
	}

	// 5. Session cookie authenticates /api/v1/clipboard upload & download.
	recPush := httptest.NewRecorder()
	reqPush := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("cookie sync"))
	for _, cookie := range cookies {
		reqPush.AddCookie(cookie)
	}
	router.ServeHTTP(recPush, reqPush)
	if recPush.Code != http.StatusOK {
		t.Fatalf("cookie push status = %d", recPush.Code)
	}

	// 6. Logout clears session and invalidates subsequent access.
	recLogout := httptest.NewRecorder()
	reqLogout := httptest.NewRequest(http.MethodGet, "/api/v1/user/logout", nil)
	for _, cookie := range cookies {
		reqLogout.AddCookie(cookie)
	}
	router.ServeHTTP(recLogout, reqLogout)
	if recLogout.Code != http.StatusOK {
		t.Fatalf("logout status = %d", recLogout.Code)
	}
	logoutCookies := recLogout.Result().Cookies()

	recAfterLogout := httptest.NewRecorder()
	reqAfterLogout := httptest.NewRequest(http.MethodGet, "/api/v1/clipboard", nil)
	for _, cookie := range logoutCookies {
		reqAfterLogout.AddCookie(cookie)
	}
	router.ServeHTTP(recAfterLogout, reqAfterLogout)
	if recAfterLogout.Code != http.StatusUnauthorized {
		t.Fatalf("post-logout /clipboard status = %d, want 401", recAfterLogout.Code)
	}
}

func TestBearerHeaderWebUISessionLessAndBasicAuthCoexistence(t *testing.T) {
	gin.SetMode(gin.TestMode)

	logger := newSilentLogger()
	store := sessions.NewCookieStore([]byte("test-secret-key-16"))
	s := &Server{
		wall:         NewWall(logger, 0),
		notifier:     NewNotifier(),
		config:       &config.Config{MaxContentLength: 1},
		log:          logger,
		sessionStore: store,
		tokenAuth:    auth.NewTokenAuth(store),
	}

	router := gin.New()
	v1 := router.Group("/api/v1")
	s.tokenAuth.RegisterRoutes(v1)
	v1.GET("/user", s.getUserHandler)
	v1.Use(s.verifyAuthMiddleware)
	v1.GET("/clipboard", s.getClipboardHandler)
	v1.POST("/clipboard", s.updateClipboardHandler)

	// 1. Reverse-proxy injected Authorization: Bearer <token> authenticates GET /api/v1/user without cookies.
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

	// 2. Invalid Bearer token on GET /api/v1/user reports loggedIn=false cleanly (consistent with 401 on /clipboard).
	recInvalidBearer := httptest.NewRecorder()
	reqInvalidBearer := httptest.NewRequest(http.MethodGet, "/api/v1/user", nil)
	reqInvalidBearer.Header.Set("Authorization", "Bearer invalid-token")
	router.ServeHTTP(recInvalidBearer, reqInvalidBearer)
	if recInvalidBearer.Code != http.StatusOK {
		t.Fatalf("invalid bearer /user status = %d, want 200", recInvalidBearer.Code)
	}
	var invalidUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recInvalidBearer.Body.Bytes(), &invalidUser); err != nil {
		t.Fatalf("decode invalid bearer /user: %v", err)
	}
	if invalidUser.LoggedIn || invalidUser.UserID != "" {
		t.Fatalf("expected loggedIn=false for invalid bearer token, got %+v", invalidUser)
	}

	// 3. Upstream HTTP Basic Auth header does not interfere with GCopy session cookie authentication.
	recLogin := httptest.NewRecorder()
	reqLogin := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/user/token/verify",
		strings.NewReader(`{"token":"G8K2P9X4"}`),
	)
	reqLogin.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recLogin, reqLogin)
	cookies := recLogin.Result().Cookies()

	recBasicUser := httptest.NewRecorder()
	reqBasicUser := httptest.NewRequest(http.MethodGet, "/api/v1/user", nil)
	reqBasicUser.Header.Set("Authorization", "Basic dXNlcjpwYXNz")
	for _, cookie := range cookies {
		reqBasicUser.AddCookie(cookie)
	}
	router.ServeHTTP(recBasicUser, reqBasicUser)
	var basicUser struct {
		UserID   string `json:"userId"`
		LoggedIn bool   `json:"loggedIn"`
	}
	if err := json.Unmarshal(recBasicUser.Body.Bytes(), &basicUser); err != nil {
		t.Fatalf("decode basic+cookie /user: %v", err)
	}
	if !basicUser.LoggedIn || basicUser.UserID != "G8K2P9X4" {
		t.Fatalf("expected Basic header to fall through to session cookie, got %+v", basicUser)
	}

	recBasicClip := httptest.NewRecorder()
	reqBasicClip := httptest.NewRequest(http.MethodPost, "/api/v1/clipboard", strings.NewReader("behind basicauth"))
	reqBasicClip.Header.Set("Authorization", "Basic dXNlcjpwYXNz")
	for _, cookie := range cookies {
		reqBasicClip.AddCookie(cookie)
	}
	router.ServeHTTP(recBasicClip, reqBasicClip)
	if recBasicClip.Code != http.StatusOK {
		t.Fatalf("expected Basic header + session cookie push to succeed, got %d", recBasicClip.Code)
	}
}
