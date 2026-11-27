// Command pocketcontext-atlas is PocketContext Atlas: the server and client in one binary.
package main

import (
	"os"

	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/client"
)

func main() {
	if handled, code := runDrop(os.Args[1:]); handled {
		os.Exit(code)
	}
	os.Exit(client.Run(os.Args[1:]))
}
