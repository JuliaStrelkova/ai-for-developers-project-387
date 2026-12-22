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

	tests := []struct {
		path string
		code int
		body string
	}{
		{"/", http.StatusOK, "<html>app</html>"},
		{"/admin/bookings", http.StatusOK, "<html>app</html>"},
		{"/assets/app.js", http.StatusOK, "console.log(1)"},
		{"/assets/missing.js", http.StatusNotFound, ""},
		{"/api/health", http.StatusOK, `"ok"`},
		{"/api/missing", http.StatusNotFound, ""},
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
		})
	}
}
