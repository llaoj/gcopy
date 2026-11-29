package log

import (
	"bytes"
	"strings"
	"testing"

	"github.com/sirupsen/logrus"
)

func TestHashUserID(t *testing.T) {
	first := hashUserID("secret", "ABC12345")
	second := hashUserID("secret", "ABC12345")
	otherSecret := hashUserID("other-secret", "ABC12345")

	if first != second {
		t.Fatalf("hashUserID is not stable: %q != %q", first, second)
	}
	if first == otherSecret {
		t.Fatalf("hashUserID should depend on the secret")
	}
	if len(first) != 16 {
		t.Fatalf("hashUserID length = %d, want 16", len(first))
	}
	if first == "ABC12345" {
		t.Fatalf("hashUserID must not return the raw userID")
	}
}

func TestAnalytics(t *testing.T) {
	var output bytes.Buffer
	base := logrus.New()
	base.SetOutput(&output)
	base.SetFormatter(&logrus.TextFormatter{
		DisableColors:    true,
		DisableTimestamp: true,
	})

	logger := New(base, "test-log-secret")
	logger.Analytics("sync_upload", "ABC12345", logrus.Fields{
		"type":  "text",
		"index": 3,
	})

	line := output.String()
	expectedUser := hashUserID("test-log-secret", "ABC12345")
	for _, want := range []string{
		"msg=ANALYTICS",
		"event=sync_upload",
		"type=text",
		"index=3",
		"user=" + expectedUser,
	} {
		if !strings.Contains(line, want) {
			t.Fatalf("analytics log %q does not contain %q", line, want)
		}
	}
	if strings.Contains(line, "ABC12345") {
		t.Fatalf("analytics log must not contain the raw token: %q", line)
	}
}

func TestAnalyticsNilSafetyAndNilFields(t *testing.T) {
	// Nil Logger or nil base logger must be a safe no-op.
	var nilLogger *Logger
	nilLogger.Analytics("active", "ABC12345", nil)

	emptyWrapper := &Logger{secret: "test-log-secret"}
	emptyWrapper.Analytics("active", "ABC12345", nil)

	// Nil fields map should be initialized automatically.
	var output bytes.Buffer
	base := logrus.New()
	base.SetOutput(&output)
	logger := New(base, "test-log-secret")
	logger.Analytics("active", "ABC12345", nil)
	if !strings.Contains(output.String(), "event=active") {
		t.Fatalf("expected event=active in output, got %q", output.String())
	}
}
