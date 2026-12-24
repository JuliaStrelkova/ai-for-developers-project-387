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
  getListBookingsQueryKey,
  useCancelBooking,
  useListBookings,
} from '../api/generated/bookings/bookings'
import type { Booking } from '../api/generated/model'
import { useGetOwner } from '../api/generated/owner/owner'
import { dayKey, formatDay, formatTime, formatZone } from '../ownerTime'

export default function AdminBookingsPage() {
  const owner = useGetOwner()
  const bookings = useListBookings()
  const [cancelling, setCancelling] = useState<Booking>()
  // The server's answer to cancelling a meeting that was no longer there.
  const [notFound, setNotFound] = useState<string>()

  const openCancel = (b: Booking) => {
    setNotFound(undefined)
    setCancelling(b)
  }

  if (owner.isPending || bookings.isPending) return <Loader />
  if (owner.data?.status !== 200 || bookings.data?.status !== 200) {
    return <Text c="red">Не удалось загрузить встречи. Обновите страницу.</Text>
  }

  const tz = owner.data.data.timezone
  const list = bookings.data.data

  return (
    <>
      {/* Above the list, not in it: it stays when no meetings are left. */}
      {notFound && (
        <Alert color="yellow" mb="sm">
          {notFound}
        </Alert>
      )}
      {list.length === 0 ? (
        <Text c="dimmed">Предстоящих встреч нет. Они появятся, когда гости запишутся.</Text>
      ) : (
        <BookingsTable list={list} timeZone={tz} onCancel={openCancel} />
      )}
      {/* Outside the list: it has to close itself after the last meeting is gone. */}
      <CancelDialog
        booking={cancelling}
        timeZone={tz}
        onNotFound={setNotFound}
        onClose={() => setCancelling(undefined)}
      />
    </>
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
      <Text size="sm" c="dimmed" mb="sm">
        Время указано по часовому поясу {formatZone(timeZone)}
      </Text>
      <Table verticalSpacing="sm">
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
          {list.map((b) => (
            <Table.Tr key={b.id}>
              <Table.Td>{formatDay(dayKey(b.start, timeZone))}</Table.Td>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>
                {formatTime(b.start, timeZone)} – {formatTime(b.end, timeZone)}
              </Table.Td>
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
                  aria-label={`Отменить встречу: ${b.guestName}, ${formatDay(dayKey(b.start, timeZone))}, ${formatTime(b.start, timeZone)}`}
                  onClick={() => onCancel(b)}
                >
                  Отменить
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </>
  )
}

function CancelDialog({
  booking,
  timeZone,
  onNotFound,
  onClose,
}: {
  booking?: Booking
  timeZone: string
  onNotFound: (message: string) => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  // 404: someone has cancelled it already. Either way the list on screen is out of date.
  const isGone = (status: number) => status === 204 || status === 404
  const cancel = useCancelBooking({
    mutation: {
      // A network error has to reach the owner: by default an offline browser holds the request back.
      networkMode: 'always',
      // Returned, so the button stays loading until the list no longer has the meeting.
      onSuccess: (res) =>
        isGone(res.status)
          ? queryClient.invalidateQueries({ queryKey: getListBookingsQueryKey() })
          : undefined,
    },
  })
  // The fetch client does not throw on an error status.
  const failed = cancel.isError || (cancel.data !== undefined && !isGone(cancel.data.status))

  const close = () => {
    cancel.reset()
    onClose()
  }
  const confirm = (id: string) =>
    cancel.mutate(
      { id },
      {
        onSuccess: (res) => {
          if (res.status === 404) onNotFound(res.data.message)
          if (isGone(res.status)) close()
        },
      },
    )

  return (
    <Modal
      opened={booking !== undefined}
      // Not while the request is on its way: its outcome would be lost.
      onClose={() => {
        if (!cancel.isPending) close()
      }}
      title="Отменить встречу?"
      closeButtonProps={{ 'aria-label': 'Закрыть', disabled: cancel.isPending }}
    >
      {booking && (
        <Stack>
          <div>
            <Text fw={600}>{booking.eventTypeTitle}</Text>
            <Text>{formatDay(dayKey(booking.start, timeZone))}</Text>
            <Text>
              {formatTime(booking.start, timeZone)} – {formatTime(booking.end, timeZone)}
            </Text>
            <Text mt="xs">{booking.guestName}</Text>
            <Text c="dimmed">{booking.guestEmail}</Text>
          </div>
          <Text size="sm">Гостю сервис ничего не сообщит: предупредите его сами.</Text>
          {failed && <Alert color="red">Не удалось отменить встречу. Попробуйте ещё раз.</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={close} disabled={cancel.isPending} data-autofocus>
              Не отменять
            </Button>
            <Button color="red" loading={cancel.isPending} onClick={() => confirm(booking.id)}>
              Отменить встречу
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  )
}
