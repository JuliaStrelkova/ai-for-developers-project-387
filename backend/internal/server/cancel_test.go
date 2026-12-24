package server_test

import (
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
)

func cancel(t *testing.T, a testAPI, id string) api.CancelBookingRes {
	t.Helper()
	res, err := a.CancelBooking(t.Context(), api.CancelBookingParams{ID: id})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func mustCancel(t *testing.T, a testAPI, id string) {
	t.Helper()
	if res, ok := cancel(t, a, id).(*api.CancelBookingNoContent); !ok {
		t.Fatalf("cancel %s = %#v, want no content", id, res)
	}
}

func TestCancelledBookingLeavesUpcoming(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	mustBook(t, a, "half", at(14, 9, 0))
	b := mustBook(t, a, "hour", at(14, 10, 0))
	mustBook(t, a, "half", at(15, 14, 0))

	mustCancel(t, a, b.ID)

	got := startsOf(upcoming(t, a))
	if want := []string{"Jan 14 09:00", "Jan 15 14:00"}; !slices.Equal(got, want) {
		t.Fatalf("upcoming after cancel = %v, want %v", got, want)
	}
}

func TestCancelledTimeIsFreeForEveryEventType(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	cancelled := mustBook(t, a, "hour", at(14, 10, 0)) // 10:00–11:00
	mustBook(t, a, "hour", at(14, 11, 0))              // 11:00–12:00, stays

	mustCancel(t, a, cancelled.ID)

	for eventType, starts := range map[string][]time.Time{
		"half": {at(14, 10, 0), at(14, 10, 30)},
		"hour": {at(14, 9, 30), at(14, 10, 0)},
	} {
		slots := slotStarts(t, a, eventType)
		for _, start := range starts {
			if !containsInstant(slots, start) {
				t.Errorf("%s slot at %s is not offered after cancel", eventType, start.Format("15:04"))
			}
		}
		if containsInstant(slots, at(14, 11, 0)) {
			t.Errorf("%s slot at 11:00 is offered, but that booking was not cancelled", eventType)
		}
	}
	if res, ok := book(t, a, booking("hour", at(14, 10, 30))).(*api.CreateBookingConflict); !ok {
		t.Errorf("book over the remaining booking = %#v, want conflict", res)
	}
	mustBook(t, a, "half", at(14, 10, 30))
}

func TestCancelOngoingBookingFreesOnlyFutureStarts(t *testing.T) {
	clock := newTestClock(wednesday)
	a := newAPIWithClock(t, clock.Now)
	withEventTypes(t, a)
	b := mustBook(t, a, "hour", at(14, 10, 0)) // 10:00–11:00
	clock.Set(at(14, 10, 15))

	mustCancel(t, a, b.ID)

	slots := slotStarts(t, a, "half")
	if len(slots) == 0 || !slots[0].Equal(at(14, 10, 30)) {
		t.Fatalf("first slot after cancel = %v, want 10:30", slots)
	}
}

func TestCancelMissingBooking(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	b := mustBook(t, a, "half", at(14, 10, 0))
	mustCancel(t, a, b.ID)

	for name, id := range map[string]string{"unknown id": "missing", "already cancelled": b.ID} {
		t.Run(name, func(t *testing.T) {
			res := cancel(t, a, id)
			e, ok := res.(*api.Error)
			if !ok || e.Message != "Бронирование не найдено: возможно, оно уже отменено" {
				t.Fatalf("cancel = %#v, want not found with message", res)
			}
		})
	}
}

func TestConcurrentCancelsOfOneBooking(t *testing.T) {
	a := newAPI(t)
	withEventTypes(t, a)
	b := mustBook(t, a, "half", at(14, 10, 0))

	const requests = 20
	results := make([]api.CancelBookingRes, requests)
	var wg sync.WaitGroup
	for i := range requests {
		wg.Go(func() {
			res, err := a.CancelBooking(t.Context(), api.CancelBookingParams{ID: b.ID})
			if err != nil {
				t.Error(err)
				return
			}
			results[i] = res
		})
	}
	wg.Wait()

	var cancelled, missing int
	for _, res := range results {
		switch res.(type) {
		case *api.CancelBookingNoContent:
			cancelled++
		case *api.Error:
			missing++
		}
	}
	if cancelled != 1 || missing != requests-1 {
		t.Fatalf("cancelled = %d, not found = %d, want 1 and %d", cancelled, missing, requests-1)
	}
}
