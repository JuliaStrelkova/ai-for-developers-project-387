import "@typespec/http";

using Http;

/** Calendar: владелец публикует типы событий, гость бронирует свободный слот. */
@service(#{ title: "Call Booking API" })
namespace CallBooking;

model Health {
  status: "ok";
}

/** Единый формат ошибки: человекочитаемое сообщение на русском. */
model Error {
  message: string;
}

model BadRequestResponse {
  @statusCode _: 400;
  @body body: Error;
}

model NotFoundResponse {
  @statusCode _: 404;
  @body body: Error;
}

model ConflictResponse {
  @statusCode _: 409;
  @body body: Error;
}

enum Weekday {
  mon,
  tue,
  wed,
  thu,
  fri,
  sat,
  sun,
}

/** Рабочие часы владельца: любой слот целиком лежит внутри них. */
model WorkingHours {
  days: Weekday[];

  /** Начало рабочего дня, HH:MM в часовом поясе владельца. */
  @example("09:00")
  start: string;

  /** Конец рабочего дня, HH:MM в часовом поясе владельца. */
  @example("18:00")
  end: string;
}

/** Единственный заранее заданный профиль владельца календаря. */
model Owner {
  name: string;

  /** Часовой пояс IANA, в котором заданы рабочие часы и показываются все времена. */
  @example("Europe/Moscow")
  timezone: string;

  workingHours: WorkingHours;

  /** Шаг стартов слотов, общий для всех типов событий. */
  slotStepMinutes: int64;

  /** Длина окна записи в календарных днях, начиная с сегодняшнего. */
  bookingWindowDays: int64;
}

/** Допустимая длительность типа события: кратна шагу 30 минут, от 30 до 240. */
alias DurationMinutes = 30 | 60 | 90 | 120 | 150 | 180 | 210 | 240;

/** Тип события: шаблон встречи, на который гость бронирует слот. */
model EventType {
  /** Задаёт владелец, используется в ссылке на запись. Уникален и неизменяем. */
  @pattern("^[a-z0-9-]{1,64}$")
  id: string;

  @minLength(1)
  @maxLength(100)
  title: string;

  @maxLength(1000)
  description: string;

  durationMinutes: DurationMinutes;
}

/** Свободный интервал длительностью в тип события. Времена в часовом поясе владельца. */
model Slot {
  start: offsetDateTime;
  end: offsetDateTime;
}

/** Данные гостя для бронирования слота. Конец интервала сервер считает по длительности типа события. */
model BookingRequest {
  eventTypeId: string;

  /** Старт одного из свободных слотов этого типа события. */
  start: offsetDateTime;

  @minLength(1)
  @maxLength(100)
  @pattern("\\S")
  guestName: string;

  @maxLength(254)
  @pattern("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")
  guestEmail: string;

  @maxLength(1000)
  comment?: string;
}

/** Занятый гостем интервал конкретного типа события. */
model Booking {
  id: string;
  eventTypeId: string;
  eventTypeTitle: string;
  start: offsetDateTime;
  end: offsetDateTime;
  guestName: string;
  guestEmail: string;
  comment?: string;
  createdAt: offsetDateTime;
}

@tag("system")
@route("/api/health")
@get
op getHealth(): Health;

@tag("owner")
@route("/api/owner")
@get
op getOwner(): Owner;

@tag("event-types")
@route("/api/event-types")
@get
op listEventTypes(): EventType[];

/** Создать тип события. 409, если id уже занят. */
@tag("event-types")
@route("/api/event-types")
@post
op createEventType(@body body: EventType): {
  @statusCode _: 201;
  @body body: EventType;
} | BadRequestResponse | ConflictResponse;

@tag("event-types")
@route("/api/event-types/{id}")
@get
op getEventType(@path id: string): EventType | NotFoundResponse;

/** Все свободные слоты окна записи для типа события, по возрастанию начала. */
@tag("event-types")
@route("/api/event-types/{id}/slots")
@get
op listSlots(@path id: string): Slot[] | NotFoundResponse;

/** Предстоящие бронирования всех типов событий (ещё не закончившиеся), по возрастанию начала. */
@tag("bookings")
@route("/api/bookings")
@get
op listBookings(): Booking[];

/**
 * Забронировать слот. 400, если старт не является слотом окна записи (вне сетки, рабочих часов, окна или в прошлом);
 * 404, если типа события нет; 409, если интервал пересекается с любым существующим бронированием.
 */
@tag("bookings")
@route("/api/bookings")
@post
op createBooking(@body body: BookingRequest): {
  @statusCode _: 201;
  @body body: Booking;
} | BadRequestResponse | NotFoundResponse | ConflictResponse;

/**
 * Отменить бронирование: оно удаляется без следа, его время снова свободно.
 * 404, если такого бронирования нет или оно уже отменено.
 */
@tag("bookings")
@route("/api/bookings/{id}")
@delete
op cancelBooking(@path id: string): {
  @statusCode _: 204;
} | NotFoundResponse;
