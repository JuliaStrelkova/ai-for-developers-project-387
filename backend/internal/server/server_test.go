package server_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/server"
)

type testAPI struct {
	*api.Client
	url string
}

// moscow is the owner's time zone; tests state the clock in it.
var moscow = time.FixedZone("MSK", 3*60*60)

// wednesday is the default test clock: Wednesday 13 January 2027, 10:15 in Moscow.
var wednesday = time.Date(2027, time.January, 13, 10, 15, 0, 0, moscow)

func newAPI(t *testing.T) testAPI {
	t.Helper()
	return newAPIAt(t, wednesday)
}

func newAPIAt(t *testing.T, now time.Time) testAPI {
	t.Helper()
	return newAPIWithClock(t, func() time.Time { return now })
}

// testClock is a clock a test moves between requests; the server reads it from its own goroutines.
type testClock struct{ now atomic.Pointer[time.Time] }

func newTestClock(now time.Time) *testClock {
	c := &testClock{}
	c.Set(now)
	return c
}

func (c *testClock) Set(now time.Time) { c.now.Store(&now) }
func (c *testClock) Now() time.Time    { return *c.now.Load() }

func newAPIWithClock(t *testing.T, now func() time.Time) testAPI {
	t.Helper()
	h, err := server.New(now)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(h)
	t.Cleanup(ts.Close)
	client, err := api.NewClient(ts.URL, api.WithClient(ts.Client()))
	if err != nil {
		t.Fatal(err)
	}
	return testAPI{Client: client, url: ts.URL}
}

// raw sends a request bypassing the typed client: for bodies it refuses to build and for wire-format checks.
func (a testAPI) raw(t *testing.T, method, path, body string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, a.url+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := res.Body.Close(); err != nil {
			t.Error(err)
		}
	}()
	got, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, got
}

// postRaw sends a body the typed client refuses to build, to exercise server-side validation.
func (a testAPI) postRaw(t *testing.T, path, body string) (int, api.Error) {
	t.Helper()
	code, got := a.raw(t, http.MethodPost, path, body)
	var e api.Error
	if err := json.Unmarshal(got, &e); err != nil {
		t.Fatalf("decode error body %q: %v", got, err)
	}
	return code, e
}

func intro() api.EventType {
	return api.EventType{
		ID:              "intro-call",
		Title:           "Знакомство",
		Description:     "Короткий звонок, чтобы познакомиться",
		DurationMinutes: api.EventTypeDurationMinutes30,
	}
}

func TestHealth(t *testing.T) {
	got, err := newAPI(t).GetHealth(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != api.HealthStatusOk {
		t.Fatalf("status = %q, want %q", got.Status, api.HealthStatusOk)
	}
}

func TestGetOwner(t *testing.T) {
	got, err := newAPI(t).GetOwner(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	want := &api.Owner{
		Name:     "Анна Петрова",
		Timezone: "Europe/Moscow",
		WorkingHours: api.WorkingHours{
			Days:  []api.Weekday{api.WeekdayMon, api.WeekdayTue, api.WeekdayWed, api.WeekdayThu, api.WeekdayFri},
			Start: "09:00",
			End:   "18:00",
		},
		SlotStepMinutes:   30,
		BookingWindowDays: 14,
	}
	gotJSON, _ := json.Marshal(got)
	wantJSON, _ := json.Marshal(want)
	if !bytes.Equal(gotJSON, wantJSON) {
		t.Fatalf("owner = %s, want %s", gotJSON, wantJSON)
	}
}

func TestEventTypesStartEmpty(t *testing.T) {
	got, err := newAPI(t).ListEventTypes(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("event types = %v, want none", got)
	}
}

func TestCreateEventType(t *testing.T) {
	a := newAPI(t)
	res, err := a.CreateEventType(t.Context(), new(intro()))
	if err != nil {
		t.Fatal(err)
	}
	created, ok := res.(*api.EventType)
	if !ok || *created != intro() {
		t.Fatalf("create = %#v, want %#v", res, intro())
	}

	got, err := a.GetEventType(t.Context(), api.GetEventTypeParams{ID: "intro-call"})
	if err != nil {
		t.Fatal(err)
	}
	if et, ok := got.(*api.EventType); !ok || *et != intro() {
		t.Fatalf("get = %#v, want %#v", got, intro())
	}

	second := intro()
	second.ID = "deep-dive"
	second.DurationMinutes = api.EventTypeDurationMinutes90
	if _, err := a.CreateEventType(t.Context(), &second); err != nil {
		t.Fatal(err)
	}
	list, err := a.ListEventTypes(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0] != intro() || list[1] != second {
		t.Fatalf("list = %v, want [intro-call deep-dive] in creation order", list)
	}
}

func TestCreateEventTypeDuplicateID(t *testing.T) {
	a := newAPI(t)
	if _, err := a.CreateEventType(t.Context(), new(intro())); err != nil {
		t.Fatal(err)
	}
	dup := intro()
	dup.Title = "Другое название"
	res, err := a.CreateEventType(t.Context(), &dup)
	if err != nil {
		t.Fatal(err)
	}
	conflict, ok := res.(*api.CreateEventTypeConflict)
	if !ok {
		t.Fatalf("create duplicate = %#v, want conflict", res)
	}
	if !strings.Contains(conflict.Message, "intro-call") {
		t.Fatalf("conflict message %q does not name the id", conflict.Message)
	}

	got, err := a.GetEventType(t.Context(), api.GetEventTypeParams{ID: "intro-call"})
	if err != nil {
		t.Fatal(err)
	}
	if et := got.(*api.EventType); et.Title != "Знакомство" {
		t.Fatalf("duplicate overwrote the original: title = %q", et.Title)
	}
}

func TestGetEventTypeNotFound(t *testing.T) {
	got, err := newAPI(t).GetEventType(t.Context(), api.GetEventTypeParams{ID: "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if e, ok := got.(*api.Error); !ok || e.Message == "" {
		t.Fatalf("get missing = %#v, want not found error with message", got)
	}
}

func TestCreateEventTypeValidation(t *testing.T) {
	valid := map[string]any{
		"id": "intro-call", "title": "Знакомство", "description": "", "durationMinutes": 30,
	}
	cases := map[string]func(map[string]any){
		"id with uppercase":     func(b map[string]any) { b["id"] = "Intro" },
		"id with space":         func(b map[string]any) { b["id"] = "intro call" },
		"empty id":              func(b map[string]any) { b["id"] = "" },
		"id longer than 64":     func(b map[string]any) { b["id"] = strings.Repeat("a", 65) },
		"empty title":           func(b map[string]any) { b["title"] = "" },
		"title longer than 100": func(b map[string]any) { b["title"] = strings.Repeat("я", 101) },
		"duration off grid":     func(b map[string]any) { b["durationMinutes"] = 45 },
		"duration too long":     func(b map[string]any) { b["durationMinutes"] = 270 },
		"missing description":   func(b map[string]any) { delete(b, "description") },
	}
	a := newAPI(t)
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			body := map[string]any{}
			for k, v := range valid {
				body[k] = v
			}
			mutate(body)
			raw, _ := json.Marshal(body)
			code, e := a.postRaw(t, "/api/event-types", string(raw))
			if code != http.StatusBadRequest || e.Message == "" {
				t.Fatalf("status = %d, message = %q, want 400 with message", code, e.Message)
			}
		})
	}

	list, err := a.ListEventTypes(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 {
		t.Fatalf("invalid requests stored event types: %v", list)
	}
}
