package server

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// WithStatic serves the frontend build in dist next to the API: /api/ goes to apiHandler, everything else is a file
// of the build or index.html, because the browser router owns page URLs such as /admin/bookings.
func WithStatic(apiHandler http.Handler, dist fs.FS) http.Handler {
	files := http.FileServerFS(dist)
	mux := http.NewServeMux()
	mux.Handle("/api/", apiHandler)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		// A URL with an extension names a file: a missing asset must stay a 404, not turn into HTML.
		if name == "" || path.Ext(name) != "" {
			files.ServeHTTP(w, r)
			return
		}
		http.ServeFileFS(w, r, dist, "index.html")
	})
	return mux
}
