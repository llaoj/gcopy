package config

var cfg *Config

type Config struct {
	Debug                bool
	Listen               string
	TLSCertFile          string
	TLSKeyFile           string
	InlineContentLimitMB int
	MaxMemory            int
}
