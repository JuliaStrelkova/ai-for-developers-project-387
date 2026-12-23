// A booking as an iCalendar file (RFC 5545): a personal entry, not an invitation,
// so there is no METHOD, ORGANIZER or ATTENDEE.
import type { Booking } from './api/generated/model'

export function calendarFile(booking: Booking, description: string, ownerName: string): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//call-booking//RU',
    'BEGIN:VEVENT',
    `UID:${booking.id}`,
    `DTSTAMP:${utcDateTime(booking.createdAt)}`,
    `DTSTART:${utcDateTime(booking.start)}`,
    `DTEND:${utcDateTime(booking.end)}`,
    `SUMMARY:${escapeText(`${booking.eventTypeTitle} — ${ownerName}`)}`,
    ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map((line) => `${fold(line)}\r\n`).join('')
}

function escapeText(text: string): string {
  return text.replace(/[\\,;]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n')
}

// Lines are at most 75 bytes of UTF-8; a longer one goes on in lines that start with a space.
function fold(line: string): string {
  const encoder = new TextEncoder()
  let folded = ''
  let bytes = 0
  // By code points, so that no character is torn apart.
  for (const char of line) {
    const size = encoder.encode(char).length
    if (bytes + size > 75) {
      folded += '\r\n '
      bytes = 1
    }
    folded += char
    bytes += size
  }
  return folded
}

// '2026-12-28T10:00:00+03:00' → '20261228T070000Z'
function utcDateTime(instant: string): string {
  return new Date(instant).toISOString().replace(/[-:]|\.\d{3}/g, '')
}
