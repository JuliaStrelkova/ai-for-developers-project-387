import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Stack,
  Table,
  Text,
  VisuallyHidden,
} from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
  type cancelBookingResponse,
  getListBookingsQueryKey,
  type listBookingsResponse,
  useCancelBooking,
  useListBookings,
} from '../api/generated/bookings/bookings'
import type { Booking } from '../api/generated/model'
import { useGetOwner } from '../api/generated/owner/owner'
import { dayKey, formatDay, formatTime, formatZone } from '../ownerTime'

export default function AdminBookingsPage() {
  const owner = useGetOwner()
  const bookings = useListBookings()
  // The meeting outlives the open state: the dialog still shows it while the closing animation runs.
  const [cancelling, setCancelling] = useState<Booking>()
  const [cancelOpened, setCancelOpened] = useState(false)
  // The server's answer to cancelling a meeting that was no longer there.
  const [notFoundMessage, setNotFoundMessage] = useState<string>()
  const cancel = useCancelMeeting({
    onNotFound: setNotFoundMessage,
    onDone: () => setCancelOpened(false),
  })

  const openCancel = (b: Booking) => {
    // On opening, not on closing: a failure stays on screen until the dialog is gone.
    cancel.reset()
    setNotFoundMessage(undefined)
    setCancelling(b)
    setCancelOpened(true)
  }

  if (owner.isPending || bookings.isPending) return <Loader />

  // Above the list, not in it: it stays when no meetings are left or they fail to reload.
  const notFoundAlert = notFoundMessage && (
    <Alert color="yellow" mb="sm">
      {notFoundMessage}
    </Alert>
  )
  if (owner.data?.status !== 200 || bookings.data?.status !== 200) {
    return (
      <>
        {notFoundAlert}
        <Text c="red">Не удалось загрузить встречи. Обновите страницу.</Text>
      </>
    )
  }

  const tz = owner.data.data.timezone
  const list = bookings.data.data

  return (
    <>
      {notFoundAlert}
      {list.length === 0 ? (
        <Text c="dimmed">Предстоящих встреч нет. Они появятся, когда гости запишутся.</Text>
      ) : (
        <BookingsTable list={list} timeZone={tz} onCancel={openCancel} />
      )}
      {/* Outside the list: it has to close itself after the last meeting is gone. */}
      <CancelDialog
        opened={cancelOpened}
        booking={cancelling}
        timeZone={tz}
        cancel={cancel}
        onClose={() => setCancelOpened(false)}
      />
    </>
  )
}

// A meeting's day and hours as the owner reads them.
function meetingTime(b: Booking, timeZone: string) {
  const start = formatTime(b.start, timeZone)
  return {
    day: formatDay(dayKey(b.start, timeZone)),
    start,
    range: `${start} – ${formatTime(b.end, timeZone)}`,
  }
}

// Stands next to every time on the page: the open dialog covers the one above the list.
function ZoneNote({ timeZone }: { timeZone: string }) {
  return (
    <Text size="sm" c="dimmed">
      Время указано по часовому поясу {formatZone(timeZone)}
    </Text>
  )
}

function BookingsTable({
  list,
  timeZone,
  onCancel,
}: {
  list: Booking[]
  timeZone: string
  onCancel: (b: Booking) => void
}) {
  return (
    <>
      <ZoneNote timeZone={timeZone} />
      <Table mt="sm" verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Дата</Table.Th>
            <Table.Th>Время</Table.Th>
            <Table.Th>Тип события</Table.Th>
            <Table.Th>Гость</Table.Th>
            <Table.Th>Комментарий</Table.Th>
            <Table.Th>
              <VisuallyHidden>Действия</VisuallyHidden>
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {list.map((b) => {
            const time = meetingTime(b, timeZone)
            return (
              <Table.Tr key={b.id}>
                <Table.Td>{time.day}</Table.Td>
                <Table.Td style={{ whiteSpace: 'nowrap' }}>{time.range}</Table.Td>
                <Table.Td>{b.eventTypeTitle}</Table.Td>
                <Table.Td>
                  <Text size="sm">{b.guestName}</Text>
                  <Text size="sm" c="dimmed">
                    {b.guestEmail}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{b.comment}</Text>
                </Table.Td>
                <Table.Td>
                  <Button
                    variant="subtle"
                    color="red"
                    size="compact-sm"
                    aria-label={`Отменить встречу: ${b.guestName}, ${time.day}, ${time.start}`}
                    onClick={() => onCancel(b)}
                  >
                    Отменить
                  </Button>
                </Table.Td>
              </Table.Tr>
            )
          })}
        </Table.Tbody>
      </Table>
    </>
  )
}

// The fetch client does not throw on an error status: this is where the status is read.
function outcomeOf(res: cancelBookingResponse) {
  if (res.status === 204) return { kind: 'cancelled' } as const
  if (res.status === 404) return { kind: 'alreadyGone', message: res.data.message } as const
  return { kind: 'failed' } as const
}

function useCancelMeeting({
  onNotFound,
  onDone,
}: {
  onNotFound: (message: string) => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  return useCancelBooking({
    mutation: {
      // A network error has to reach the owner: by default an offline browser holds the request back.
      networkMode: 'always',
      onSuccess: async (res, { id }) => {
        const outcome = outcomeOf(res)
        if (outcome.kind === 'failed') return

        const queryKey = getListBookingsQueryKey()
        // A reload already on its way would undo the removal when it is cancelled or answers.
        await queryClient.cancelQueries({ queryKey })
        queryClient.setQueryData<listBookingsResponse>(queryKey, (old) =>
          old?.status === 200 ? { ...old, data: old.data.filter((b) => b.id !== id) } : old,
        )
        // Not awaited: the outcome is known, whatever happens to the reload.
        void queryClient.invalidateQueries({ queryKey })

        if (outcome.kind === 'alreadyGone') onNotFound(outcome.message)
        onDone()
      },
    },
  })
}

function CancelDialog({
  opened,
  booking,
  timeZone,
  cancel,
  onClose,
}: {
  opened: boolean
  booking?: Booking
  timeZone: string
  cancel: ReturnType<typeof useCancelMeeting>
  onClose: () => void
}) {
  const failed = cancel.isError || (cancel.data && outcomeOf(cancel.data).kind === 'failed')
  const time = booking && meetingTime(booking, timeZone)

  return (
    <Modal
      opened={opened}
      // Not while the request is on its way: its outcome would be lost.
      onClose={() => {
        if (!cancel.isPending) onClose()
      }}
      title="Отменить встречу?"
      closeButtonProps={{ 'aria-label': 'Закрыть', disabled: cancel.isPending }}
    >
      {booking && time && (
        <Stack>
          <div>
            <Text fw={600}>{booking.eventTypeTitle}</Text>
            <Text>{time.day}</Text>
            <Text>{time.range}</Text>
            <ZoneNote timeZone={timeZone} />
            <Text mt="xs">{booking.guestName}</Text>
            <Text c="dimmed">{booking.guestEmail}</Text>
          </div>
          {failed && <Alert color="red">Не удалось отменить встречу. Попробуйте ещё раз.</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={cancel.isPending} data-autofocus>
              Не отменять
            </Button>
            <Button
              color="red"
              loading={cancel.isPending}
              onClick={() => {
                // The buttons stay while the dialog closes: a click there must not cancel.
                if (opened) cancel.mutate({ id: booking.id })
              }}
            >
              Отменить встречу
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  )
}
