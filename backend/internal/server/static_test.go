package server_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/server"
)

func TestWithStatic(t *testing.T) {
	apiHandler, err := server.New(time.Now)
	if err != nil {
		t.Fatal(err)
	}
	h := server.WithStatic(apiHandler, fstest.MapFS{
		"index.html":    {Data: []byte("<html>app</html>")},
		"assets/app.js": {Data: []byte("console.log(1)")},
	})

	const immutable = "public, max-age=31536000, immutable"
	tests := []struct {
		path  string
		code  int
		body  string
		cache string
	}{
		{"/", http.StatusOK, "<html>app</html>", ""},
		{"/index.html", http.StatusMovedPermanently, "", ""},
		{"/admin/bookings", http.StatusOK, "<html>app</html>", ""},
		{"/assets/app.js", http.StatusOK, "console.log(1)", immutable},
		// The file server redirects a trailing slash: the redirect must not be cached for a year.
		{"/assets/app.js/", http.StatusMovedPermanently, "", ""},
		{"/assets/missing.js", http.StatusNotFound, "", ""},
		{"/assets/missing", http.StatusOK, "<html>app</html>", ""},
		{"/assets/", http.StatusOK, "<html>app</html>", ""},
		{"/api/health", http.StatusOK, `"ok"`, ""},
		{"/api/missing", http.StatusNotFound, "", ""},
	}
	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodGet, tt.path, nil))
			if rec.Code != tt.code {
				t.Errorf("status = %d, want %d", rec.Code, tt.code)
			}
			if !strings.Contains(rec.Body.String(), tt.body) {
				t.Errorf("body = %q, want it to contain %q", rec.Body, tt.body)
			}
			if strings.Contains(rec.Body.String(), "<html>") != strings.Contains(tt.body, "<html>") {
				t.Errorf("unexpected index.html in %q", rec.Body)
			}
			if got := rec.Header().Get("Cache-Control"); got != tt.cache {
				t.Errorf("Cache-Control = %q, want %q", got, tt.cache)
			}
		})
	}
}
