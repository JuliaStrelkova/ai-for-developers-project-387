import { Alert, Button, Group, Paper, Stack, Text, TextInput, Textarea, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { IconCircleCheck } from '@tabler/icons-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { useCreateBooking } from '../api/generated/bookings/bookings'
import type { Booking, EventType, Slot } from '../api/generated/model'
import { calendarFile } from '../calendarFile'
import { dayKey, formatDay, formatTime, formatZone } from '../ownerTime'

// The contract's rule for guestEmail, repeated so the guest sees the error before sending.
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function BookingForm({
  eventType,
  slot,
  timeZone,
  onBooked,
  onConflict,
  onBack,
}: {
  eventType: EventType
  slot: Slot
  timeZone: string
  onBooked: (b: Booking) => void
  onConflict: (message: string) => void
  onBack: () => void
}) {
  const create = useCreateBooking()
  const [error, setError] = useState<string>()
  const form = useForm({
    initialValues: { guestName: '', guestEmail: '', comment: '' },
    validate: {
      guestName: (v) => (v.trim() ? null : 'Укажите имя'),
      guestEmail: (v) =>
        emailPattern.test(v.trim()) ? null : 'Укажите email, например anna@example.com',
    },
  })

  const submit = form.onSubmit(async (values) => {
    setError(undefined)
    const comment = values.comment.trim()
    const res = await create.mutateAsync({
      data: {
        eventTypeId: eventType.id,
        start: slot.start,
        guestName: values.guestName.trim(),
        guestEmail: values.guestEmail.trim(),
        ...(comment && { comment }),
      },
    })
    if (res.status === 201) onBooked(res.data)
    else if (res.status === 409) onConflict(res.data.message)
    else setError(res.data.message)
  })

  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        <div>
          <Text fw={600}>{formatDay(dayKey(slot.start, timeZone))}</Text>
          <Text c="dimmed" size="sm">
            {formatTime(slot.start, timeZone)} – {formatTime(slot.end, timeZone)}
          </Text>
        </div>
        <TextInput label="Имя" withAsterisk autoFocus {...form.getInputProps('guestName')} />
        <TextInput label="Email" withAsterisk {...form.getInputProps('guestEmail')} />
        <Textarea
          label="Комментарий"
          placeholder="Что хотите обсудить?"
          autosize
          minRows={2}
          {...form.getInputProps('comment')}
        />
        {error && <Alert color="red">{error}</Alert>}
        <Group grow>
          <Button variant="default" onClick={onBack}>
            Назад
          </Button>
          <Button type="submit" loading={create.isPending}>
            Записаться
          </Button>
        </Group>
      </Stack>
    </form>
  )
}

function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Not at once: the browser may still be about to read the file.
  setTimeout(() => URL.revokeObjectURL(url))
}

export function BookingConfirmation({
  booking,
  eventType,
  ownerName,
  timeZone,
}: {
  booking: Booking
  eventType: EventType
  ownerName: string
  timeZone: string
}) {
  const addToCalendar = () =>
    download(
      `${eventType.id}.ics`,
      'text/calendar;charset=utf-8',
      calendarFile(booking, eventType.description, ownerName),
    )

  return (
    <Paper withBorder radius="lg" p="xl" maw={520} mx="auto">
      <Stack align="center" gap="sm" ta="center">
        <IconCircleCheck size={48} color="var(--mantine-color-green-6)" />
        <Title order={2}>Вы записаны</Title>
        <Text fw={600}>{eventType.title}</Text>
        <Text>{formatDay(dayKey(booking.start, timeZone))}</Text>
        <Text>
          {formatTime(booking.start, timeZone)} – {formatTime(booking.end, timeZone)}
        </Text>
        <Text size="sm" c="dimmed">
          Время указано по часовому поясу {formatZone(timeZone)}
        </Text>
        <Button onClick={addToCalendar} mt="md">
          Добавить в календарь
        </Button>
        <Button component={Link} to="/book" variant="subtle">
          Записаться на другое событие
        </Button>
      </Stack>
    </Paper>
  )
}
