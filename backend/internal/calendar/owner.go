// Package calendar holds the domain: the owner profile and the event types guests book.
package calendar

import (
	"time"
	_ "time/tzdata" // the owner's time zone must load on hosts without a zoneinfo database
)

// Owner is the single predefined calendar owner.
type Owner struct {
	Name     string
	Location *time.Location
	// WorkDays are the days with working hours; other days have no slots.
	WorkDays []time.Weekday
	// DayStart and DayEnd are offsets from local midnight in Location.
	DayStart, DayEnd time.Duration
	// SlotStep is the grid of slot starts, shared by all event types.
	SlotStep time.Duration
	// WindowDays is the booking window length in calendar days, starting today.
	WindowDays int
}

// DefaultOwner returns the owner profile the service runs with.
func DefaultOwner() Owner {
	moscow, err := time.LoadLocation("Europe/Moscow")
	if err != nil {
		panic(err) // embedded tzdata makes this unreachable
	}
	return Owner{
		Name:       "Анна Петрова",
		Location:   moscow,
		WorkDays:   []time.Weekday{time.Monday, time.Tuesday, time.Wednesday, time.Thursday, time.Friday},
		DayStart:   9 * time.Hour,
		DayEnd:     18 * time.Hour,
		SlotStep:   30 * time.Minute,
		WindowDays: 14,
	}
}
