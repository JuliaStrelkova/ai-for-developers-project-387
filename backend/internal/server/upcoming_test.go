package server_test

import (
	"testing"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
)

func upcoming(t *testing.T, a testAPI) []api.Booking {
	t.Helper()
	got, err := a.ListBookings(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func startsOf(bookings []api.Booking) []string {
	var starts []string
	for _, b := range bookings {
		starts = append(starts, b.Start.In(moscow).Format("Jan 2 15:04"))
	}
	return starts
}

func TestUpcomingStartsEmpty(t *testing.T) {
	if got := upcoming(t, newAPI(t)); len(got) != 0 {
		t.Fatalf("upcoming = %v, want none", startsOf(got))
	}
}

func TestUpcomingListsEveryEventTypeEarliestFirst(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	// Booked out of order and across both event types.
	mustBook(t, a, "half", at(15, 14, 0))
	mustBook(t, a, "hour", at(14, 10, 0))
	mustBook(t, a, "half", at(14, 9, 0))

	got := upcoming(t, a)
	want := []string{"Jan 14 09:00", "Jan 14 10:00", "Jan 15 14:00"}
	if starts := startsOf(got); len(starts) != len(want) || starts[0] != want[0] || starts[1] != want[1] || starts[2] != want[2] {
		t.Fatalf("upcoming starts = %v, want %v", starts, want)
	}

	hour := got[1]
	if hour.EventTypeId != "hour" || hour.EventTypeTitle != "hour" {
		t.Errorf("event type = %q / %q, want hour", hour.EventTypeId, hour.EventTypeTitle)
	}
	if !hour.End.Equal(at(14, 11, 0)) || hour.GuestName != "Иван" || hour.GuestEmail != "ivan@example.com" {
		t.Errorf("booking = %+v", hour)
	}
}

func TestUpcomingKeepsOngoingAndDropsEnded(t *testing.T) {
	clock := newTestClock(wednesday)
	a := newAPIWithClock(t, clock.Now)
	withEventTypes(t, a)
	mustBook(t, a, "hour", at(14, 10, 0)) // 10:00–11:00
	mustBook(t, a, "half", at(14, 12, 0)) // 12:00–12:30

	for _, c := range []struct {
		now  time.Time
		want []string
	}{
		{at(14, 10, 30), []string{"Jan 14 10:00", "Jan 14 12:00"}}, // first is in progress
		{at(14, 11, 0), []string{"Jan 14 12:00"}},                  // first ended exactly now
		{at(14, 12, 30), nil},                                      // both ended
	} {
		clock.Set(c.now)
		got := startsOf(upcoming(t, a))
		if len(got) != len(c.want) || (len(got) > 0 && got[0] != c.want[0]) {
			t.Errorf("at %s upcoming = %v, want %v", c.now.Format("15:04"), got, c.want)
		}
	}
}

func TestCreatedBookingCarriesEventTypeTitle(t *testing.T) {
	a := newAPI(t)
	if _, err := a.CreateEventType(t.Context(), new(intro())); err != nil {
		t.Fatal(err)
	}
	b := mustBook(t, a, "intro-call", at(14, 10, 0))
	if b.EventTypeTitle != "Знакомство" {
		t.Fatalf("eventTypeTitle = %q, want Знакомство", b.EventTypeTitle)
	}
}
