import {
  Alert,
  Anchor,
  Button,
  Code,
  Grid,
  Loader,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core'
import { useForm } from '@mantine/form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import {
  getListEventTypesQueryKey,
  useCreateEventType,
  useListEventTypes,
} from '../api/generated/event-types/event-types'
import { EventTypeDurationMinutes } from '../api/generated/model'
import { formatDuration } from '../format'

const durations = Object.values(EventTypeDurationMinutes).map((m) => ({
  value: String(m),
  label: formatDuration(m),
}))

export default function AdminEventTypesPage() {
  return (
    <Grid gap="xl">
      <Grid.Col span={{ base: 12, md: 5 }}>
        <CreateEventTypeForm />
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 7 }}>
        <EventTypesTable />
      </Grid.Col>
    </Grid>
  )
}

function CreateEventTypeForm() {
  const queryClient = useQueryClient()
  const create = useCreateEventType()
  const [serverError, setServerError] = useState<string>()
  const form = useForm({
    initialValues: { id: '', title: '', description: '', durationMinutes: '30' },
    validate: {
      id: (v) =>
        /^[a-z0-9-]{1,64}$/.test(v)
          ? null
          : 'Только латиница в нижнем регистре, цифры и дефис, до 64 символов',
      title: (v) => (v.trim() ? null : 'Укажите название'),
    },
  })

  const submit = form.onSubmit(async (values) => {
    setServerError(undefined)
    const res = await create.mutateAsync({
      data: {
        id: values.id,
        title: values.title.trim(),
        description: values.description.trim(),
        durationMinutes: Number(values.durationMinutes) as EventTypeDurationMinutes,
      },
    })
    if (res.status === 201) {
      form.reset()
      await queryClient.invalidateQueries({ queryKey: getListEventTypesQueryKey() })
    } else if (res.status === 409) {
      form.setFieldError('id', res.data.message)
    } else {
      setServerError(res.data.message)
    }
  })

  return (
    <Paper withBorder radius="lg" p="lg">
      <form onSubmit={submit}>
        <Stack>
          <Title order={4}>Новый тип события</Title>
          <TextInput
            label="id"
            description="Используется в ссылке на запись: /book/<id>"
            placeholder="intro-call"
            withAsterisk
            {...form.getInputProps('id')}
          />
          <TextInput
            label="Название"
            placeholder="Знакомство"
            withAsterisk
            {...form.getInputProps('title')}
          />
          <Textarea label="Описание" autosize minRows={2} {...form.getInputProps('description')} />
          <Select
            label="Длительность"
            data={durations}
            allowDeselect={false}
            withAsterisk
            {...form.getInputProps('durationMinutes')}
          />
          {serverError && <Alert color="red">{serverError}</Alert>}
          <Button type="submit" loading={create.isPending}>
            Создать
          </Button>
        </Stack>
      </form>
    </Paper>
  )
}

function EventTypesTable() {
  const list = useListEventTypes()
  if (list.isPending) return <Loader />
  const eventTypes = list.data?.status === 200 ? list.data.data : []
  if (eventTypes.length === 0) {
    return (
      <Text c="dimmed">Типов событий пока нет. Создайте первый — он сразу появится у гостей.</Text>
    )
  }
  return (
    <Table verticalSpacing="sm">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Название</Table.Th>
          <Table.Th>id</Table.Th>
          <Table.Th>Длительность</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {eventTypes.map((et) => (
          <Table.Tr key={et.id}>
            <Table.Td>
              <Text fw={500}>{et.title}</Text>
              {et.description && (
                <Text size="sm" c="dimmed">
                  {et.description}
                </Text>
              )}
            </Table.Td>
            <Table.Td>
              <Anchor component={Link} to={`/book/${et.id}`}>
                <Code>{et.id}</Code>
              </Anchor>
            </Table.Td>
            <Table.Td>{formatDuration(et.durationMinutes)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  )
}
