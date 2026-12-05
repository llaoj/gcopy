package server

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/llaoj/gcopy/internal/server/auth"
)

const contextKeyUserID = "userId"

func getUserIDFromContext(c *gin.Context) (string, bool) {
	value, ok := c.Get(contextKeyUserID)
	if !ok {
		return "", false
	}
	userID, ok := value.(string)
	return userID, ok && userID != ""
}

func (s *Server) getUserHandler(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Vary", "Authorization")

	if token, ok := auth.ExtractBearerToken(c.GetHeader("Authorization")); ok {
		s.log.Analytics("active", token, nil)
		c.JSON(http.StatusOK, gin.H{
			"userId":   token,
			"loggedIn": true,
		})
		return
	}

	// Not logged in: return an explicit unauthenticated state instead of 404
	// to avoid noisy "404" console errors in browsers (especially Safari).
	c.JSON(http.StatusOK, gin.H{
		"userId":   "",
		"loggedIn": false,
	})
}

func (s *Server) verifyAuthMiddleware(c *gin.Context) {
	token, ok := auth.ExtractBearerToken(c.GetHeader("Authorization"))
	if !ok && c.Request.Method == http.MethodGet && c.Request.URL.Path == "/api/v1/clipboard" {
		queryToken := strings.TrimSpace(c.Query("token"))
		if auth.ValidateTokenFormat(queryToken) == nil {
			token = queryToken
			ok = true
		}
	}
	if !ok {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"message": "Unauthorized"})
		return
	}

	c.Set(contextKeyUserID, token)
	c.Next()
}
