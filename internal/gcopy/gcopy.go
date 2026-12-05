package gcopy

import "time"

type Clipboard struct {
	// Monotonic version of the clipboard (Unix milliseconds; 0 means empty)
	Index int64
	// The type of the clipboard, text screenshot & file
	Type string
	// The copied file name, required when the type is file
	FileName string
	// The chunk of data, less than 2^32(2GB).
	Data []byte
	// Create time of the data
	CreatedAt time.Time
	// The client where the clipboard data from, format: <os-name> <browser-name>
	ClientName string
	MIMEType   string
	// Total file byte length and live relay state when streaming a large file (Data is nil).
	FileSize int64
	Stream   *ClipboardStream
}
