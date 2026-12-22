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
			if isAsset(dist, r.URL.Path) {
				// Vite puts a content hash into these names, so the content behind a URL never changes.
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			files.ServeHTTP(w, r)
			return
		}
		http.ServeFileFS(w, r, dist, "index.html")
	})
	return mux
}

// isAsset reports whether urlPath is the exact URL of an existing file under /assets/. Other spellings of it, such as
// a trailing slash, get a redirect from the file server, which must not be cached for a year.
func isAsset(dist fs.FS, urlPath string) bool {
	if !strings.HasPrefix(urlPath, "/assets/") {
		return false
	}
	info, err := fs.Stat(dist, strings.TrimPrefix(urlPath, "/"))
	return err == nil && !info.IsDir()
}
