// Command server runs the call booking API and, when STATIC_DIR is set, serves the frontend build from it.
package main

import (
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/server"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	srv, err := server.New(time.Now)
	if err != nil {
		return err
	}
	if dir := os.Getenv("STATIC_DIR"); dir != "" {
		srv = server.WithStatic(srv, os.DirFS(dir))
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	httpSrv := &http.Server{Addr: ":" + port, Handler: srv, ReadHeaderTimeout: 5 * time.Second}
	slog.Info("listening", "addr", httpSrv.Addr)
	return httpSrv.ListenAndServe()
}
