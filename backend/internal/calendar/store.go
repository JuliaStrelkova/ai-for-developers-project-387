package calendar

import (
	"errors"
	"slices"
	"sync"
	"time"
)

// EventType is a meeting template the owner publishes and guests book.
type EventType struct {
	ID          string
	Title       string
	Description string
	Duration    time.Duration
}

// Booking is an interval a guest took for one event type.
type Booking struct {
	ID          string
	EventTypeID string
	// EventTypeTitle is a snapshot: event types never change after creation.
	EventTypeTitle string
	Interval
	GuestName  string
	GuestEmail string
	Comment    string
	CreatedAt  time.Time
}

var (
	// ErrEventTypeExists means an event type with the same ID is already stored.
	ErrEventTypeExists = errors.New("event type already exists")
	// ErrOverlap means the interval overlaps an existing booking of any event type.
	ErrOverlap = errors.New("interval overlaps a booking")
)

// Store keeps the calendar in process memory: a restart loses everything.
type Store struct {
	mu         sync.Mutex
	eventTypes []EventType
	bookings   []Booking
}

// NewStore returns an empty store.
func NewStore() *Store {
	return &Store{}
}

// AddEventType stores et, or returns ErrEventTypeExists if its ID is taken.
func (s *Store) AddEventType(et EventType) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.find(et.ID); ok {
		return ErrEventTypeExists
	}
	s.eventTypes = append(s.eventTypes, et)
	return nil
}

// EventTypes returns all event types in creation order.
func (s *Store) EventTypes() []EventType {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]EventType(nil), s.eventTypes...)
}

// EventType returns the event type with the given ID.
func (s *Store) EventType(id string) (EventType, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.find(id)
}

func (s *Store) find(id string) (EventType, bool) {
	for _, et := range s.eventTypes {
		if et.ID == id {
			return et, true
		}
	}
	return EventType{}, false
}

// AddBooking stores b unless its interval overlaps an existing booking, in which case it returns ErrOverlap.
// The check and the insert happen under one lock, so of concurrent overlapping bookings exactly one succeeds.
func (s *Store) AddBooking(b Booking) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, other := range s.bookings {
		if other.Overlaps(b.Interval) {
			return ErrOverlap
		}
	}
	s.bookings = append(s.bookings, b)
	return nil
}

// DeleteBooking removes the booking with the given ID and reports whether it was stored.
// It takes the same lock as AddBooking, so of concurrent deletions of one booking exactly one succeeds.
func (s *Store) DeleteBooking(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := len(s.bookings)
	s.bookings = slices.DeleteFunc(s.bookings, func(b Booking) bool { return b.ID == id })
	return len(s.bookings) < n
}

// Busy returns the intervals of all bookings.
func (s *Store) Busy() []Interval {
	s.mu.Lock()
	defer s.mu.Unlock()
	busy := make([]Interval, len(s.bookings))
	for i, b := range s.bookings {
		busy[i] = b.Interval
	}
	return busy
}

// Upcoming returns the bookings that have not ended by now, of every event type, earliest first.
func (s *Store) Upcoming(now time.Time) []Booking {
	s.mu.Lock()
	defer s.mu.Unlock()
	var upcoming []Booking
	for _, b := range s.bookings {
		if b.End.After(now) {
			upcoming = append(upcoming, b)
		}
	}
	slices.SortFunc(upcoming, func(a, b Booking) int { return a.Start.Compare(b.Start) })
	return upcoming
}
