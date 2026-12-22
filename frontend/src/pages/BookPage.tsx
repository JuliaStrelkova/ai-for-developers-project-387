import { Badge, Card, Group, Loader, SimpleGrid, Text, Title } from '@mantine/core'
import { Link } from 'react-router'

import { useListEventTypes } from '../api/generated/event-types/event-types'
import { useGetOwner } from '../api/generated/owner/owner'
import { formatDuration } from '../format'
import Page from '../Page'

export default function BookPage() {
  const owner = useGetOwner()
  const list = useListEventTypes()
  const ownerName = owner.data?.status === 200 ? owner.data.data.name : undefined
  const eventTypes = list.data?.status === 200 ? list.data.data : []

  return (
    <Page>
      <Title order={2}>Выберите тип события</Title>
      {ownerName && (
        <Text c="dimmed" mt={4}>
          Звонок с владельцем календаря: {ownerName}
        </Text>
      )}
      {list.isPending ? (
        <Loader mt="xl" />
      ) : eventTypes.length === 0 ? (
        <Text c="dimmed" mt="xl">
          Владелец пока не открыл запись: типов событий нет.
        </Text>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} mt="xl">
          {eventTypes.map((et) => (
            <Card
              key={et.id}
              component={Link}
              to={`/book/${et.id}`}
              withBorder
              radius="lg"
              padding="lg"
            >
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Title order={4}>{et.title}</Title>
                <Badge variant="light">{formatDuration(et.durationMinutes)}</Badge>
              </Group>
              {et.description && (
                <Text size="sm" c="dimmed" mt="xs">
                  {et.description}
                </Text>
              )}
            </Card>
          ))}
        </SimpleGrid>
      )}
    </Page>
  )
}
