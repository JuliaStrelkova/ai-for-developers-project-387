import { Tabs, Title } from '@mantine/core'
import { Outlet, useLocation, useNavigate } from 'react-router'

import Page from '../Page'

const sections = [
  { path: '/admin', label: 'Типы событий' },
  { path: '/admin/bookings', label: 'Предстоящие встречи' },
]

export default function AdminLayout() {
  const { pathname } = useLocation()
  const navigate = useNavigate()

  return (
    <Page>
      <Title order={2} mb="md">
        Админка
      </Title>
      <Tabs value={pathname} onChange={(path) => path && navigate(path)} mb="lg">
        <Tabs.List>
          {sections.map((s) => (
            <Tabs.Tab key={s.path} value={s.path}>
              {s.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <Outlet />
    </Page>
  )
}
