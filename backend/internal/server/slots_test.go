package server_test

import (
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
)

func at(day int, hour, minute int) time.Time {
	return time.Date(2027, time.January, day, hour, minute, 0, 0, moscow)
}

// slotsOf creates an event type with the given duration and returns its slots.
func slotsOf(t *testing.T, a testAPI, duration api.EventTypeDurationMinutes) []api.Slot {
	t.Helper()
	et := intro()
	et.DurationMinutes = duration
	if _, err := a.CreateEventType(t.Context(), &et); err != nil {
		t.Fatal(err)
	}
	res, err := a.ListSlots(t.Context(), api.ListSlotsParams{ID: et.ID})
	if err != nil {
		t.Fatal(err)
	}
	slots, ok := res.(*api.ListSlotsOKApplicationJSON)
	if !ok {
		t.Fatalf("list slots = %#v, want slots", res)
	}
	return *slots
}

// byDay groups slot starts by day of January 2027 in Moscow.
func byDay(slots []api.Slot) map[int][]time.Time {
	days := map[int][]time.Time{}
	for _, s := range slots {
		start := s.Start.In(moscow)
		days[start.Day()] = append(days[start.Day()], start)
	}
	return days
}

func TestSlotsCoverWorkDaysOfTheWindow(t *testing.T) {
	days := byDay(slotsOf(t, newAPI(t), api.EventTypeDurationMinutes30))

	// Window: Wed 13 .. Tue 26 January. Weekends 16, 17, 23, 24 have no working hours.
	want := []int{13, 14, 15, 18, 19, 20, 21, 22, 25, 26}
	if len(days) != len(want) {
		t.Fatalf("days with slots = %v, want %v", keys(days), want)
	}
	for _, d := range want {
		if len(days[d]) == 0 {
			t.Errorf("no slots on %d January", d)
		}
	}
	if len(days[27]) != 0 {
		t.Errorf("27 January is the 15th day, outside the window, but has slots")
	}
}

func TestSlotsFollowWorkingHoursAndGrid(t *testing.T) {
	cases := []struct {
		duration  api.EventTypeDurationMinutes
		count     int
		lastStart time.Time
	}{
		{api.EventTypeDurationMinutes30, 18, at(14, 17, 30)},
		{api.EventTypeDurationMinutes60, 17, at(14, 17, 0)},
		{api.EventTypeDurationMinutes90, 16, at(14, 16, 30)},
		{api.EventTypeDurationMinutes240, 11, at(14, 14, 0)},
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%v min", c.duration), func(t *testing.T) {
			thursday := byDay(slotsOf(t, newAPI(t), c.duration))[14]
			if len(thursday) != c.count {
				t.Fatalf("slots on Thursday = %d, want %d", len(thursday), c.count)
			}
			if !thursday[0].Equal(at(14, 9, 0)) {
				t.Errorf("first start = %s, want 09:00", thursday[0].Format("15:04"))
			}
			if last := thursday[len(thursday)-1]; !last.Equal(c.lastStart) {
				t.Errorf("last start = %s, want %s", last.Format("15:04"), c.lastStart.Format("15:04"))
			}
			for i := 1; i < len(thursday); i++ {
				if step := thursday[i].Sub(thursday[i-1]); step != 30*time.Minute {
					t.Fatalf("step between %s and %s = %s, want 30m",
						thursday[i-1].Format("15:04"), thursday[i].Format("15:04"), step)
				}
			}
		})
	}
}

func TestSlotEndsAfterDuration(t *testing.T) {
	for _, s := range slotsOf(t, newAPI(t), api.EventTypeDurationMinutes90) {
		if got := s.End.Sub(s.Start); got != 90*time.Minute {
			t.Fatalf("slot %s–%s lasts %s, want 1h30m", s.Start, s.End, got)
		}
	}
}

func TestTodaySlotsStartAfterNow(t *testing.T) {
	cases := map[string]struct {
		now   time.Time
		first time.Time
	}{
		"between grid points": {at(13, 10, 15), at(13, 10, 30)},
		"exactly on a start":  {at(13, 10, 30), at(13, 11, 0)},
		"before working day":  {at(13, 7, 0), at(13, 9, 0)},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			today := byDay(slotsOf(t, newAPIAt(t, c.now), api.EventTypeDurationMinutes30))[13]
			if len(today) == 0 || !today[0].Equal(c.first) {
				t.Fatalf("first slot today = %v, want %s", today, c.first.Format("15:04"))
			}
		})
	}

	t.Run("after working day", func(t *testing.T) {
		days := byDay(slotsOf(t, newAPIAt(t, at(13, 17, 45)), api.EventTypeDurationMinutes30))
		if len(days[13]) != 0 {
			t.Fatalf("slots today after hours = %v, want none", days[13])
		}
		if len(days[26]) == 0 {
			t.Fatal("window must still reach 26 January")
		}
	})
}

func TestWindowStartsTodayInOwnerTimeZone(t *testing.T) {
	// 22:30 UTC on Friday 15 January is already Saturday 16 January in Moscow:
	// the window starts on Saturday, so its first slots are on Monday 18 and it reaches Friday 29.
	days := byDay(slotsOf(t, newAPIAt(t, time.Date(2027, time.January, 15, 22, 30, 0, 0, time.UTC)), api.EventTypeDurationMinutes30))
	if len(days[15]) != 0 {
		t.Errorf("Friday 15 is yesterday in Moscow but has slots")
	}
	if len(days[29]) == 0 {
		t.Errorf("Friday 29 is the 14th day of the window but has no slots")
	}
}

func TestSlotsUseOwnerOffset(t *testing.T) {
	a := newAPI(t)
	slotsOf(t, a, api.EventTypeDurationMinutes30)
	_, body := a.raw(t, http.MethodGet, "/api/event-types/intro-call/slots", "")
	if want := `"start":"2027-01-13T10:30:00+03:00"`; !strings.Contains(string(body), want) {
		t.Fatalf("body does not contain %s:\n%.200s", want, body)
	}
}

func TestSlotsOfUnknownEventType(t *testing.T) {
	res, err := newAPI(t).ListSlots(t.Context(), api.ListSlotsParams{ID: "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if e, ok := res.(*api.Error); !ok || e.Message == "" {
		t.Fatalf("list slots of missing = %#v, want not found error", res)
	}
}

func keys(m map[int][]time.Time) []int {
	return slices.Sorted(maps.Keys(m))
}
