import { Loader, Table, Text } from '@mantine/core'

import { useListBookings } from '../api/generated/bookings/bookings'
import { useGetOwner } from '../api/generated/owner/owner'
import { dayKey, formatDay, formatTime, formatZone } from '../ownerTime'

export default function AdminBookingsPage() {
  const owner = useGetOwner()
  const bookings = useListBookings()

  if (owner.isPending || bookings.isPending) return <Loader />
  if (owner.data?.status !== 200 || bookings.data?.status !== 200) {
    return <Text c="red">Не удалось загрузить встречи. Обновите страницу.</Text>
  }

  const tz = owner.data.data.timezone
  const list = bookings.data.data
  if (list.length === 0) {
    return <Text c="dimmed">Предстоящих встреч нет. Они появятся, когда гости запишутся.</Text>
  }

  return (
    <>
      <Text size="sm" c="dimmed" mb="sm">
        Время указано по часовому поясу {formatZone(tz)}
      </Text>
      <Table verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Дата</Table.Th>
            <Table.Th>Время</Table.Th>
            <Table.Th>Тип события</Table.Th>
            <Table.Th>Гость</Table.Th>
            <Table.Th>Комментарий</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {list.map((b) => (
            <Table.Tr key={b.id}>
              <Table.Td>{formatDay(dayKey(b.start, tz))}</Table.Td>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>
                {formatTime(b.start, tz)} – {formatTime(b.end, tz)}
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
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </>
  )
}
