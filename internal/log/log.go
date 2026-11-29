package log

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"

	"github.com/sirupsen/logrus"
)

// Logger wraps logrus and adds application-specific event logging.
type Logger struct {
	*logrus.Logger
	secret string
}

func New(base *logrus.Logger, secret string) *Logger {
	return &Logger{
		Logger: base,
		secret: secret,
	}
}

// Analytics records a pseudonymous usage event.
func (l *Logger) Analytics(event, userID string, fields logrus.Fields) {
	if l == nil || l.Logger == nil {
		return
	}
	if fields == nil {
		fields = logrus.Fields{}
	}
	fields["event"] = event
	fields["user"] = hashUserID(l.secret, userID)
	l.WithFields(fields).Info("ANALYTICS")
}

// hashUserID returns a stable, pseudonymous 16-char hex digest for userID using secret.
func hashUserID(secret, userID string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(userID))
	return hex.EncodeToString(mac.Sum(nil))[:16]
}
