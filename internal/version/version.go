package version

import "fmt"

var version = "UNKNOWN"

func Version() string {
	return version
}

func PrintVersion() {
	fmt.Println(version)
}
