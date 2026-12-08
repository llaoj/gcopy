package server

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/llaoj/gcopy/internal/gcopy"
	"github.com/sirupsen/logrus"
)

const maxStreamChunkBytes = 16 * 1024 * 1024

func (s *Server) registerStreamClipboardHandler(c *gin.Context, userID string) {
	fileName := strings.TrimSpace(c.GetHeader(gcopy.HeaderFileName))
	fileSize, err := strconv.ParseInt(strings.TrimSpace(c.GetHeader(gcopy.HeaderFileSize)), 10, 64)
	if fileName == "" || err != nil || fileSize <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Request header invalid"})
		return
	}

	// Streaming entries are always TypeFile: derive a download MIME instead of
	// trusting the client-supplied Content-Type.
	mimeType, _ := sanitizeClipboardMIMEType(gcopy.TypeFile, c.GetHeader("Content-Type"))
	clientName := parseClientName(c.GetHeader("User-Agent"))

	now := time.Now()
	s.clipboardMu.Lock()
	index := nextClipboardIndex(s.wall.Get(userID), now)
	clipboard := &gcopy.Clipboard{
		Index:      index,
		Type:       gcopy.TypeFile,
		FileName:   fileName,
		FileSize:   fileSize,
		Stream:     gcopy.NewClipboardStream(),
		CreatedAt:  now,
		ClientName: clientName,
		MIMEType:   mimeType,
	}
	s.wall.Set(userID, clipboard)
	s.clipboardMu.Unlock()

	if s.notifier != nil {
		s.notifier.Notify(userID, ClipboardEvent{
			Index:      clipboard.Index,
			Type:       clipboard.Type,
			ClientName: clipboard.ClientName,
			Stream:     true,
		})
	}

	s.log.Analytics("sync_stream_offer", userID, logrus.Fields{
		"type":  clipboard.Type,
		"index": clipboard.Index,
		"size":  clipboard.FileSize,
	})

	c.Header(gcopy.HeaderIndex, strconv.FormatInt(clipboard.Index, 10))
	c.Status(http.StatusOK)
}

func (s *Server) serveStreamClipboard(c *gin.Context, userID string, clipboard *gcopy.Clipboard) {
	// Probe request from browser pullClipboard() carries X-Index header:
	// return lightweight metadata headers without opening a download pipe.
	if rawValues, isProbe := c.Request.Header[http.CanonicalHeaderKey(gcopy.HeaderIndex)]; isProbe {
		var reqIndex int64
		if len(rawValues) > 0 {
			reqIndex, _ = strconv.ParseInt(strings.TrimSpace(rawValues[0]), 10, 64)
		}
		c.Header(gcopy.HeaderIndex, strconv.FormatInt(clipboard.Index, 10))
		if reqIndex == clipboard.Index {
			c.Status(http.StatusOK)
			return
		}
		c.Header(gcopy.HeaderType, clipboard.Type)
		c.Header(gcopy.HeaderFileName, clipboard.FileName)
		c.Header(gcopy.HeaderClientName, clipboard.ClientName)
		c.Header(gcopy.HeaderStream, "true")
		c.Status(http.StatusOK)
		return
	}

	etag := fmt.Sprintf("%q", strconv.FormatInt(clipboard.Index, 10))
	if ifRange := strings.TrimSpace(c.GetHeader("If-Range")); ifRange != "" && ifRange != etag {
		c.Status(http.StatusPreconditionFailed)
		return
	}

	start, end, isPartial, ok := parseByteRange(c.GetHeader("Range"), clipboard.FileSize)
	if !ok {
		c.Header("Content-Range", fmt.Sprintf("bytes */%d", clipboard.FileSize))
		c.Status(http.StatusRequestedRangeNotSatisfiable)
		return
	}

	sess, err := clipboard.Stream.StartDownload(start, end)
	if err != nil {
		c.Status(http.StatusGone)
		return
	}

	// Re-derive the MIME from the clipboard type so stale or malicious stored
	// values cannot be served as an executable document.
	mimeType, _ := sanitizeClipboardMIMEType(clipboard.Type, clipboard.MIMEType)
	c.Header("Content-Type", mimeType)
	c.Header("Content-Length", strconv.FormatInt(end-start+1, 10))
	c.Header("Accept-Ranges", "bytes")
	c.Header("ETag", etag)
	c.Header(gcopy.HeaderIndex, strconv.FormatInt(clipboard.Index, 10))
	c.Header(gcopy.HeaderType, clipboard.Type)
	c.Header(gcopy.HeaderFileName, clipboard.FileName)
	c.Header(gcopy.HeaderClientName, clipboard.ClientName)
	c.Header(gcopy.HeaderStream, "true")
	c.Header("Content-Disposition", formatAttachmentDisposition(clipboard.FileName))
	c.Header("Cache-Control", "no-store, no-transform")
	c.Header("X-Accel-Buffering", "no")

	if isPartial {
		c.Header("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, clipboard.FileSize))
		c.Status(http.StatusPartialContent)
	} else {
		c.Status(http.StatusOK)
	}
	c.Writer.WriteHeaderNow()
	c.Writer.Flush()

	pullOffset := start
	if s.notifier != nil {
		s.notifier.Notify(userID, ClipboardEvent{
			Index:      clipboard.Index,
			Type:       clipboard.Type,
			ClientName: clipboard.ClientName,
			Stream:     true,
			PullOffset: &pullOffset,
		})
	}

	if err := clipboard.Stream.CopyToWriter(c.Request.Context(), sess, c.Writer, c.Writer.Flush); err != nil {
		return
	}

	s.log.Analytics("sync_stream_download", userID, logrus.Fields{
		"type":  clipboard.Type,
		"index": clipboard.Index,
		"size":  end - start + 1,
	})
}

func (s *Server) streamClipboardChunkHandler(c *gin.Context) {
	userID, ok := getUserIDFromContext(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Unauthorized"})
		return
	}

	reqIndex, indexErr := strconv.ParseInt(strings.TrimSpace(c.GetHeader(gcopy.HeaderIndex)), 10, 64)
	offset, offsetErr := strconv.ParseInt(strings.TrimSpace(c.GetHeader(gcopy.HeaderOffset)), 10, 64)
	if indexErr != nil || reqIndex <= 0 || offsetErr != nil || offset < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Request header invalid"})
		return
	}

	clipboard := s.wall.Get(userID)
	if clipboard == nil || clipboard.Index != reqIndex || clipboard.Stream == nil {
		c.Status(http.StatusGone)
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxStreamChunkBytes)
	nextOffset, err := clipboard.Stream.WriteChunk(offset, c.Request.Body)
	if err == nil {
		c.Header(gcopy.HeaderOffset, strconv.FormatInt(nextOffset, 10))
		c.Status(http.StatusOK)
		return
	}

	if errors.Is(err, gcopy.ErrStreamClosed) {
		c.Status(http.StatusGone)
		return
	}
	if errors.Is(err, gcopy.ErrNoReceiver) || errors.Is(err, gcopy.ErrOffsetMismatch) {
		c.Header(gcopy.HeaderOffset, strconv.FormatInt(nextOffset, 10))
		c.Status(http.StatusConflict)
		return
	}

	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"message": "Chunk exceeds maximum size"})
		return
	}

	c.Header(gcopy.HeaderOffset, strconv.FormatInt(nextOffset, 10))
	c.Status(http.StatusBadGateway)
}

func (s *Server) deleteClipboardHandler(c *gin.Context) {
	userID, ok := getUserIDFromContext(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "Unauthorized"})
		return
	}

	reqIndex, err := strconv.ParseInt(strings.TrimSpace(c.GetHeader(gcopy.HeaderIndex)), 10, 64)
	if err != nil || reqIndex <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"message": "Request header invalid"})
		return
	}

	if s.wall.DeleteIfIndex(userID, reqIndex) && s.notifier != nil {
		s.notifier.Notify(userID, ClipboardEvent{Index: 0})
	}
	c.Status(http.StatusOK)
}

func parseByteRange(rangeHeader string, totalSize int64) (start, end int64, isPartial, ok bool) {
	if totalSize <= 0 {
		return 0, 0, false, false
	}
	trimmed := strings.TrimSpace(rangeHeader)
	if trimmed == "" {
		return 0, totalSize - 1, false, true
	}
	if !strings.HasPrefix(trimmed, "bytes=") {
		return 0, 0, false, false
	}
	spec := strings.TrimSpace(strings.TrimPrefix(trimmed, "bytes="))
	if strings.Contains(spec, ",") {
		return 0, 0, false, false
	}
	parts := strings.SplitN(spec, "-", 2)
	if len(parts) != 2 || parts[0] == "" {
		return 0, 0, false, false
	}

	parsedStart, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || parsedStart < 0 || parsedStart >= totalSize {
		return 0, 0, false, false
	}

	parsedEnd := totalSize - 1
	if parts[1] != "" {
		parsedEnd, err = strconv.ParseInt(parts[1], 10, 64)
		if err != nil || parsedEnd < parsedStart {
			return 0, 0, false, false
		}
		if parsedEnd >= totalSize {
			parsedEnd = totalSize - 1
		}
	}
	return parsedStart, parsedEnd, true, true
}

func formatAttachmentDisposition(rawFileName string) string {
	decoded, err := url.PathUnescape(rawFileName)
	if err != nil || decoded == "" {
		decoded = rawFileName
	}
	asciiFallback := strings.Map(func(r rune) rune {
		if r < 0x20 || r > 0x7e || r == '"' || r == '\\' {
			return '_'
		}
		return r
	}, decoded)
	if asciiFallback == "" {
		asciiFallback = "download"
	}
	encodedUTF8 := url.PathEscape(decoded)
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, asciiFallback, encodedUTF8)
}
