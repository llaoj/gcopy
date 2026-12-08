package server

import (
	"mime"
	"strings"

	"github.com/llaoj/gcopy/internal/gcopy"
)

// safeInlineImageMIMETypes lists the raster image types that may be served
// inline. SVG is deliberately excluded: it is an image type that can carry
// script and would execute on the GCopy origin when opened directly.
var safeInlineImageMIMETypes = map[string]struct{}{
	"image/png":  {},
	"image/jpeg": {},
	"image/gif":  {},
	"image/webp": {},
	"image/bmp":  {},
	"image/avif": {},
}

// sanitizeClipboardMIMEType derives the Content-Type served for a clipboard
// from its type instead of trusting the client-supplied header. inline reports
// whether the browser may render the payload without Content-Disposition:
// attachment; everything else must be a download.
func sanitizeClipboardMIMEType(clipboardType, rawMIMEType string) (mimeType string, inline bool) {
	switch clipboardType {
	case gcopy.TypeText:
		// Clipboard text is data, never a document: HTML stored by a client is
		// served as inert plain text.
		return "text/plain; charset=utf-8", true
	case gcopy.TypeScreenshot:
		trimmed := strings.TrimSpace(rawMIMEType)
		// Screenshots default to PNG when the client does not declare an image
		// type (curl --data-binary sends form-urlencoded by default).
		if trimmed == "" || strings.HasPrefix(trimmed, "application/x-www-form-urlencoded") {
			return "image/png", true
		}
		mediaType, _, err := mime.ParseMediaType(trimmed)
		if err == nil {
			if _, ok := safeInlineImageMIMETypes[mediaType]; ok {
				return mediaType, true
			}
		}
		return "application/octet-stream", false
	default:
		// Files and unknown types are always downloads.
		return "application/octet-stream", false
	}
}

// clipboardAttachmentFileName picks a non-empty download name so
// formatAttachmentDisposition never emits an empty filename* parameter.
func clipboardAttachmentFileName(clipboard *gcopy.Clipboard) string {
	if clipboard.FileName != "" {
		return clipboard.FileName
	}
	if clipboard.Type == gcopy.TypeScreenshot {
		return "screenshot"
	}
	return "clipboard"
}
