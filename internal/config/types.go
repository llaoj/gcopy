package config

var cfg *Config

type Config struct {
	Debug            bool
	Listen           string
	TLSCertFile      string
	TLSKeyFile       string
	MaxContentLength int
	MaxMemory        int
}
