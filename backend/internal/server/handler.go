// Package server implements the API handlers generated from the contract.
package server

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-faster/jx"
	"github.com/ogen-go/ogen/ogenerrors"

	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/api"
	"github.com/JuliaStrelkova/ai-for-developers-project-387/backend/internal/calendar"
)

// New returns the HTTP handler of the API with an empty in-memory calendar.
// now is the clock the booking window is computed from.
func New(now func() time.Time) (http.Handler, error) {
	h := &handler{owner: calendar.DefaultOwner(), store: calendar.NewStore(), now: now}
	return api.NewServer(h, api.WithErrorHandler(writeError))
}

type handler struct {
	owner calendar.Owner
	store *calendar.Store
	now   func() time.Time
}

var _ api.Handler = (*handler)(nil)

// GetHealth reports that the service is up.
func (*handler) GetHealth(context.Context) (*api.Health, error) {
	return &api.Health{Status: api.HealthStatusOk}, nil
}

// GetOwner returns the predefined owner profile.
func (h *handler) GetOwner(context.Context) (*api.Owner, error) {
	o := h.owner
	days := make([]api.Weekday, len(o.WorkDays))
	for i, d := range o.WorkDays {
		days[i] = weekdays[d]
	}
	return &api.Owner{
		Name:     o.Name,
		Timezone: o.Location.String(),
		WorkingHours: api.WorkingHours{
			Days:  days,
			Start: clock(o.DayStart),
			End:   clock(o.DayEnd),
		},
		SlotStepMinutes:   int64(o.SlotStep / time.Minute),
		BookingWindowDays: int64(o.WindowDays),
	}, nil
}

// ListEventTypes returns all event types.
func (h *handler) ListEventTypes(context.Context) ([]api.EventType, error) {
	ets := h.store.EventTypes()
	res := make([]api.EventType, len(ets))
	for i, et := range ets {
		res[i] = toAPIEventType(et)
	}
	return res, nil
}

// CreateEventType stores a new event type; the contract has already validated its fields.
func (h *handler) CreateEventType(_ context.Context, req *api.EventType) (api.CreateEventTypeRes, error) {
	et := calendar.EventType{
		ID:          req.ID,
		Title:       req.Title,
		Description: req.Description,
		Duration:    time.Duration(req.DurationMinutes) * time.Minute,
	}
	if err := h.store.AddEventType(et); err != nil {
		if errors.Is(err, calendar.ErrEventTypeExists) {
			return &api.CreateEventTypeConflict{
				Message: fmt.Sprintf("Тип события с id «%s» уже существует", et.ID),
			}, nil
		}
		return nil, err
	}
	res := toAPIEventType(et)
	return &res, nil
}

// GetEventType returns one event type by ID.
func (h *handler) GetEventType(_ context.Context, p api.GetEventTypeParams) (api.GetEventTypeRes, error) {
	et, ok := h.store.EventType(p.ID)
	if !ok {
		return notFound(p.ID), nil
	}
	res := toAPIEventType(et)
	return &res, nil
}

// ListSlots returns the free slots of the booking window for one event type.
func (h *handler) ListSlots(_ context.Context, p api.ListSlotsParams) (api.ListSlotsRes, error) {
	et, ok := h.store.EventType(p.ID)
	if !ok {
		return notFound(p.ID), nil
	}
	slots := h.owner.Slots(et.Duration, h.now(), h.store.Busy())
	res := make(api.ListSlotsOKApplicationJSON, len(slots))
	for i, s := range slots {
		res[i] = api.Slot{Start: s.Start, End: s.End}
	}
	return &res, nil
}

// CreateBooking books a free slot of an event type; the contract has already validated the guest's fields.
func (h *handler) CreateBooking(_ context.Context, req *api.BookingRequest) (api.CreateBookingRes, error) {
	et, ok := h.store.EventType(req.EventTypeId)
	if !ok {
		return &api.CreateBookingNotFound{Message: notFound(req.EventTypeId).Message}, nil
	}
	now := h.now()
	if !h.owner.IsSlot(req.Start, et.Duration, now) {
		return &api.CreateBookingBadRequest{
			Message: "Это время недоступно для записи: выберите слот из календаря",
		}, nil
	}
	start := req.Start.In(h.owner.Location)
	b := calendar.Booking{
		ID:             rand.Text(),
		EventTypeID:    et.ID,
		EventTypeTitle: et.Title,
		Interval:       calendar.Interval{Start: start, End: start.Add(et.Duration)},
		GuestName:      strings.TrimSpace(req.GuestName),
		GuestEmail:     req.GuestEmail,
		Comment:        strings.TrimSpace(req.Comment.Or("")),
		CreatedAt:      now.In(h.owner.Location),
	}
	if err := h.store.AddBooking(b); err != nil {
		if errors.Is(err, calendar.ErrOverlap) {
			return &api.CreateBookingConflict{Message: "Это время уже занято — выберите другое"}, nil
		}
		return nil, err
	}
	return toAPIBooking(b), nil
}

// ListBookings returns the upcoming bookings of every event type, earliest first.
func (h *handler) ListBookings(context.Context) ([]api.Booking, error) {
	bookings := h.store.Upcoming(h.now())
	res := make([]api.Booking, len(bookings))
	for i, b := range bookings {
		res[i] = *toAPIBooking(b)
	}
	return res, nil
}

// CancelBooking removes a booking, which frees its time.
func (h *handler) CancelBooking(_ context.Context, p api.CancelBookingParams) (api.CancelBookingRes, error) {
	if !h.store.DeleteBooking(p.ID) {
		return &api.Error{Message: "Бронирование не найдено: возможно, оно уже отменено"}, nil
	}
	return &api.CancelBookingNoContent{}, nil
}

func toAPIBooking(b calendar.Booking) *api.Booking {
	res := &api.Booking{
		ID:             b.ID,
		EventTypeId:    b.EventTypeID,
		EventTypeTitle: b.EventTypeTitle,
		Start:          b.Start,
		End:            b.End,
		GuestName:      b.GuestName,
		GuestEmail:     b.GuestEmail,
		CreatedAt:      b.CreatedAt,
	}
	if b.Comment != "" {
		res.Comment = api.NewOptString(b.Comment)
	}
	return res
}

func toAPIEventType(et calendar.EventType) api.EventType {
	return api.EventType{
		ID:              et.ID,
		Title:           et.Title,
		Description:     et.Description,
		DurationMinutes: api.EventTypeDurationMinutes(et.Duration / time.Minute),
	}
}

func notFound(id string) *api.Error {
	return &api.Error{Message: fmt.Sprintf("Тип события «%s» не найден", id)}
}

var weekdays = map[time.Weekday]api.Weekday{
	time.Monday:    api.WeekdayMon,
	time.Tuesday:   api.WeekdayTue,
	time.Wednesday: api.WeekdayWed,
	time.Thursday:  api.WeekdayThu,
	time.Friday:    api.WeekdayFri,
	time.Saturday:  api.WeekdaySat,
	time.Sunday:    api.WeekdaySun,
}

func clock(d time.Duration) string {
	return fmt.Sprintf("%02d:%02d", int(d.Hours()), int(d.Minutes())%60)
}

// writeError renders every error ogen raises (invalid request, internal failure) in the contract's Error shape.
func writeError(_ context.Context, w http.ResponseWriter, r *http.Request, err error) {
	code := ogenerrors.ErrorCode(err)
	msg := "Некорректный запрос: " + err.Error()
	if code >= http.StatusInternalServerError {
		slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
		msg = "Внутренняя ошибка сервера"
	}
	e := jx.GetEncoder()
	defer jx.PutEncoder(e)
	e.Obj(func(e *jx.Encoder) {
		e.Field("message", func(e *jx.Encoder) { e.Str(msg) })
	})
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_, _ = w.Write(e.Bytes())
}
