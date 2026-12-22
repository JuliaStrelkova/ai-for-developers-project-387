package calendar

import (
	"slices"
	"time"
)

// Interval is a half-open time range [Start, End).
type Interval struct {
	Start, End time.Time
}

// Overlaps reports whether i and j share any instant; intervals that only touch do not overlap.
func (i Interval) Overlaps(j Interval) bool {
	return i.Start.Before(j.End) && j.Start.Before(i.End)
}

// Slots returns every start the owner offers for a meeting of duration d, in ascending order:
// on work days of the booking window that begins today, on the SlotStep grid from DayStart,
// ending no later than DayEnd, starting strictly after now, and not overlapping any busy interval.
// Times are in the owner's Location.
func (o Owner) Slots(d time.Duration, now time.Time, busy []Interval) []Interval {
	now = now.In(o.Location)
	var slots []Interval
	for day := range o.WindowDays {
		midnight := time.Date(now.Year(), now.Month(), now.Day()+day, 0, 0, 0, 0, o.Location)
		if !slices.Contains(o.WorkDays, midnight.Weekday()) {
			continue
		}
		dayEnd := midnight.Add(o.DayEnd)
		for start := midnight.Add(o.DayStart); !start.Add(d).After(dayEnd); start = start.Add(o.SlotStep) {
			slot := Interval{Start: start, End: start.Add(d)}
			if start.After(now) && !slices.ContainsFunc(busy, slot.Overlaps) {
				slots = append(slots, slot)
			}
		}
	}
	return slots
}

// IsSlot reports whether start begins a slot of duration d, ignoring other bookings:
// on the grid, within working hours and the booking window, and after now.
func (o Owner) IsSlot(start time.Time, d time.Duration, now time.Time) bool {
	return slices.ContainsFunc(o.Slots(d, now, nil), func(s Interval) bool { return s.Start.Equal(start) })
}
