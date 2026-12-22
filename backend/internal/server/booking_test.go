package server_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
)

// withEventTypes creates a 60-minute "hour" and a 30-minute "half" event type.
func withEventTypes(t *testing.T, a testAPI) {
	t.Helper()
	for id, d := range map[string]api.EventTypeDurationMinutes{
		"hour": api.EventTypeDurationMinutes60,
		"half": api.EventTypeDurationMinutes30,
	} {
		et := api.EventType{ID: id, Title: id, DurationMinutes: d}
		if _, err := a.CreateEventType(t.Context(), &et); err != nil {
			t.Fatal(err)
		}
	}
}

func booking(eventTypeID string, start time.Time) *api.BookingRequest {
	return &api.BookingRequest{
		EventTypeId: eventTypeID,
		Start:       start,
		GuestName:   "Иван",
		GuestEmail:  "ivan@example.com",
	}
}

func book(t *testing.T, a testAPI, req *api.BookingRequest) api.CreateBookingRes {
	t.Helper()
	res, err := a.CreateBooking(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func mustBook(t *testing.T, a testAPI, eventTypeID string, start time.Time) *api.Booking {
	t.Helper()
	res := book(t, a, booking(eventTypeID, start))
	b, ok := res.(*api.Booking)
	if !ok {
		t.Fatalf("book %s at %s = %#v, want booking", eventTypeID, start.Format("Jan 2 15:04"), res)
	}
	return b
}

func slotStarts(t *testing.T, a testAPI, eventTypeID string) []time.Time {
	t.Helper()
	res, err := a.ListSlots(t.Context(), api.ListSlotsParams{ID: eventTypeID})
	if err != nil {
		t.Fatal(err)
	}
	var starts []time.Time
	for _, s := range *res.(*api.ListSlotsOKApplicationJSON) {
		starts = append(starts, s.Start)
	}
	return starts
}

func containsInstant(ts []time.Time, want time.Time) bool {
	for _, t := range ts {
		if t.Equal(want) {
			return true
		}
	}
	return false
}

func TestCreateBooking(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)

	b := mustBook(t, a, "hour", at(14, 10, 0))
	if !b.End.Equal(at(14, 11, 0)) {
		t.Errorf("end = %s, want 11:00", b.End)
	}
	if b.ID == "" || b.EventTypeId != "hour" || b.GuestName != "Иван" || b.GuestEmail != "ivan@example.com" {
		t.Errorf("booking = %+v", b)
	}
	if b.Comment.Set {
		t.Errorf("comment = %q, want none", b.Comment.Value)
	}
	if !b.CreatedAt.Equal(wednesday) {
		t.Errorf("createdAt = %s, want the clock's now", b.CreatedAt)
	}
	if containsInstant(slotStarts(t, a, "hour"), at(14, 10, 0)) {
		t.Error("booked slot is still offered")
	}
}

func TestBookingTrimsGuestInput(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	req := booking("half", at(14, 10, 0))
	req.GuestName = "  Иван  "
	req.Comment = api.NewOptString("  Обсудим проект  ")

	b, ok := book(t, a, req).(*api.Booking)
	if !ok || b.GuestName != "Иван" || b.Comment.Or("") != "Обсудим проект" {
		t.Fatalf("booking = %#v, want trimmed name and comment", b)
	}
}

func TestBookedSlotLeavesEveryEventType(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	mustBook(t, a, "hour", at(14, 10, 0))

	for start, free := range map[time.Time]bool{
		at(14, 9, 30):  true,  // ends at 10:00, touches the booking
		at(14, 10, 0):  false, // same start
		at(14, 10, 30): false, // inside
		at(14, 11, 0):  true,  // starts when the booking ends
	} {
		if got := containsInstant(slotStarts(t, a, "half"), start); got != free {
			t.Errorf("30-minute slot at %s free = %v, want %v", start.Format("15:04"), got, free)
		}
	}
	hourSlots := slotStarts(t, a, "hour")
	if containsInstant(hourSlots, at(14, 9, 30)) {
		t.Error("60-minute slot at 09:30 overlaps 10:00–11:00 but is offered")
	}
	if !containsInstant(hourSlots, at(14, 9, 0)) {
		t.Error("60-minute slot at 09:00 ends at 10:00 and must stay free")
	}
}

func TestBookingOverlapsAcrossEventTypes(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	mustBook(t, a, "hour", at(14, 10, 0)) // 10:00–11:00

	cases := []struct {
		eventType string
		start     time.Time
		conflict  bool
	}{
		{"half", at(14, 10, 30), true}, // partial overlap of another type
		{"half", at(14, 10, 0), true},  // same start
		{"hour", at(14, 9, 30), true},  // 09:30–10:30 overlaps the start
		{"half", at(14, 11, 0), false}, // starts exactly at the end
		{"half", at(14, 9, 30), false}, // ends exactly at the start
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%s at %s", c.eventType, c.start.Format("15:04")), func(t *testing.T) {
			res := book(t, a, booking(c.eventType, c.start))
			_, isConflict := res.(*api.CreateBookingConflict)
			if isConflict != c.conflict {
				t.Fatalf("book = %#v, conflict %v, want %v", res, isConflict, c.conflict)
			}
			if c.conflict && res.(*api.CreateBookingConflict).Message == "" {
				t.Fatal("conflict without message")
			}
		})
	}
}

func TestBookingAcceptsTheSameInstantInAnyOffset(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	b := mustBook(t, a, "half", at(14, 10, 0).UTC())
	if _, offset := b.Start.Zone(); offset != 3*60*60 {
		t.Errorf("start offset = %ds, want the owner's +03:00", offset)
	}
}

func TestBookingStartMustBeASlot(t *testing.T) {
	cases := map[string]time.Time{
		"off the grid":         at(14, 10, 15),
		"before working hours": at(14, 8, 30),
		"ends after hours":     at(14, 17, 30), // 60 minutes until 18:30
		"weekend":              at(16, 10, 0),
		"already started":      at(13, 10, 0), // now is 10:15
		"exactly now":          at(13, 10, 15),
		"after the window":     at(27, 10, 0),
		"before the window":    at(12, 10, 0),
	}
	a := newAPI(t)
	withEventTypes(t, a)
	for name, start := range cases {
		t.Run(name, func(t *testing.T) {
			res := book(t, a, booking("hour", start))
			if e, ok := res.(*api.CreateBookingBadRequest); !ok || e.Message == "" {
				t.Fatalf("book at %s = %#v, want bad request", start, res)
			}
		})
	}
}

func TestBookingUnknownEventType(t *testing.T) {
	res := book(t, newAPI(t), booking("missing", at(14, 10, 0)))
	if e, ok := res.(*api.CreateBookingNotFound); !ok || e.Message == "" {
		t.Fatalf("book unknown type = %#v, want not found", res)
	}
}

func TestBookingGuestValidation(t *testing.T) {
	valid := map[string]any{
		"eventTypeId": "half", "start": "2027-01-14T10:00:00+03:00",
		"guestName": "Иван", "guestEmail": "ivan@example.com",
	}
	cases := map[string]func(map[string]any){
		"empty name":           func(b map[string]any) { b["guestName"] = "" },
		"blank name":           func(b map[string]any) { b["guestName"] = "   " },
		"email without at":     func(b map[string]any) { b["guestEmail"] = "ivan.example.com" },
		"email without domain": func(b map[string]any) { b["guestEmail"] = "ivan@" },
		"email with space":     func(b map[string]any) { b["guestEmail"] = "iv an@example.com" },
		"missing email":        func(b map[string]any) { delete(b, "guestEmail") },
		"start without offset": func(b map[string]any) { b["start"] = "2027-01-14T10:00:00" },
	}
	a := newAPI(t)
	withEventTypes(t, a)
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			body := map[string]any{}
			for k, v := range valid {
				body[k] = v
			}
			mutate(body)
			raw, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			code, e := a.postRaw(t, "/api/bookings", string(raw))
			if code != http.StatusBadRequest || e.Message == "" {
				t.Fatalf("status = %d, message = %q, want 400 with message", code, e.Message)
			}
		})
	}
	if !containsInstant(slotStarts(t, a, "half"), at(14, 10, 0)) {
		t.Fatal("an invalid request took the slot")
	}
}

func TestConcurrentBookingsOfOneSlot(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)

	const guests = 20
	results := make([]api.CreateBookingRes, guests)
	var wg sync.WaitGroup
	for i := range guests {
		wg.Go(func() {
			// Alternate event types: overlap is forbidden across types too.
			eventType, start := "hour", at(14, 10, 0)
			if i%2 == 1 {
				eventType, start = "half", at(14, 10, 30)
			}
			res, err := a.CreateBooking(t.Context(), booking(eventType, start))
			if err != nil {
				t.Error(err)
				return
			}
			results[i] = res
		})
	}
	wg.Wait()

	var created, conflicts int
	for _, res := range results {
		switch res.(type) {
		case *api.Booking:
			created++
		case *api.CreateBookingConflict:
			conflicts++
		}
	}
	if created != 1 || conflicts != guests-1 {
		t.Fatalf("created = %d, conflicts = %d, want 1 and %d", created, conflicts, guests-1)
	}
}
