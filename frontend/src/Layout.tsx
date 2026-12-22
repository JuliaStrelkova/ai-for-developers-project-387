import { Anchor, Box, Container, Group, Text, ThemeIcon } from '@mantine/core'
import { IconCalendarTime } from '@tabler/icons-react'
import { Link, Outlet } from 'react-router'

export default function Layout() {
  return (
    <Box mih="100vh" style={{ display: 'flex', flexDirection: 'column' }}>
      <Box
        component="header"
        bg="gray.0"
        style={{ borderBottom: '1px solid var(--mantine-color-gray-3)' }}
      >
        <Container size="lg" py="md">
          <Group justify="space-between">
            <Anchor component={Link} to="/" underline="never" c="dark">
              <Group gap={6}>
                <ThemeIcon variant="transparent" size="sm">
                  <IconCalendarTime />
                </ThemeIcon>
                <Text fw={700}>Calendar</Text>
              </Group>
            </Anchor>
            <Group gap="xl">
              <Anchor component={Link} to="/book" c="dimmed" size="sm">
                Записаться
              </Anchor>
              <Anchor component={Link} to="/admin" c="dimmed" size="sm">
                Админка
              </Anchor>
            </Group>
          </Group>
        </Container>
      </Box>
      <Box component="main" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <Outlet />
      </Box>
    </Box>
  )
}
