import {
  Badge,
  Box,
  Button,
  Container,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconArrowRight } from '@tabler/icons-react'
import { Link } from 'react-router'

const features = [
  'Выбор типа события и свободного слота на ближайшие 14 дней.',
  'Запись с подтверждением и комментарием к встрече.',
  'Управление типами событий и просмотр предстоящих встреч в админке.',
]

const background = [
  'radial-gradient(circle at 15% 15%, var(--mantine-color-blue-2), transparent 45%)',
  'radial-gradient(circle at 85% 5%, var(--mantine-color-orange-1), transparent 40%)',
  'var(--mantine-color-gray-0)',
].join(', ')

export default function HomePage() {
  return (
    <Box style={{ flex: 1, background }}>
      <Container size="lg" py={56}>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing={64}>
          <Stack gap="lg" align="flex-start">
            <Badge variant="white" color="gray" size="lg">
              Быстрая запись на звонок
            </Badge>
            <Title order={1} fz={48}>
              Calendar
            </Title>
            <Text size="lg" c="dimmed">
              Запишитесь на звонок за минуту: выберите тип события и удобное время.
            </Text>
            <Button
              component={Link}
              to="/book"
              size="lg"
              rightSection={<IconArrowRight size={18} />}
            >
              Записаться
            </Button>
          </Stack>
          <Paper withBorder radius="lg" p="xl" bg="rgba(255, 255, 255, 0.7)">
            <Title order={3} mb="md">
              Возможности
            </Title>
            <List spacing="sm" size="sm" c="dimmed">
              {features.map((feature) => (
                <List.Item key={feature}>{feature}</List.Item>
              ))}
            </List>
          </Paper>
        </SimpleGrid>
      </Container>
    </Box>
  )
}
