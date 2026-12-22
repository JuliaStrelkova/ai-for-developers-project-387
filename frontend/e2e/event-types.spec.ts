import { expect, test, type Page } from '@playwright/test'

// The backend keeps state in memory for the whole run, so every test uses its own id.
const uniqueId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${test.info().workerIndex}`

async function fillEventType(
  page: Page,
  fields: { id: string; title: string; description?: string },
) {
  await page.getByLabel('id').fill(fields.id)
  await page.getByLabel('Название').fill(fields.title)
  if (fields.description) await page.getByLabel('Описание').fill(fields.description)
}

test('владелец создаёт тип события, и гость его видит', async ({ page }) => {
  const id = uniqueId('intro')
  const title = `Знакомство ${id}`

  await page.goto('/admin')
  await fillEventType(page, { id, title, description: 'Короткий звонок' })
  await page.getByRole('combobox', { name: 'Длительность' }).click()
  await page.getByRole('option', { name: '1 ч', exact: true }).click()
  await page.getByRole('button', { name: 'Создать' }).click()

  const row = page.getByRole('row', { name: new RegExp(title) })
  await expect(row).toContainText(id)
  await expect(row).toContainText('1 ч')
  await expect(page.getByLabel('id')).toHaveValue('')

  await page.getByRole('banner').getByRole('link', { name: 'Записаться' }).click()
  const card = page.getByRole('link', { name: new RegExp(title) })
  await expect(card).toContainText('Короткий звонок')
  await expect(card).toContainText('1 ч')

  await card.click()
  await expect(page).toHaveURL(`/book/${id}`)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
})

test('занятый id показывает ошибку в форме', async ({ page, request }) => {
  const id = uniqueId('taken')
  const created = await request.post('/api/event-types', {
    data: { id, title: 'Первый', description: '', durationMinutes: 30 },
  })
  expect(created.status()).toBe(201)

  await page.goto('/admin')
  await fillEventType(page, { id, title: 'Второй' })
  await page.getByRole('button', { name: 'Создать' }).click()

  await expect(page.getByText(`Тип события с id «${id}» уже существует`)).toBeVisible()
  await expect(page.getByRole('row', { name: /Второй/ })).toHaveCount(0)
})

test('некорректный id не отправляется', async ({ page }) => {
  await page.goto('/admin')
  await fillEventType(page, { id: 'Intro Call', title: 'Знакомство' })
  await page.getByRole('button', { name: 'Создать' }).click()

  await expect(page.getByText('Только латиница в нижнем регистре')).toBeVisible()
})

test('несуществующий тип события', async ({ page }) => {
  await page.goto(`/book/${uniqueId('missing')}`)
  await expect(page.getByRole('heading', { name: 'Тип события не найден' })).toBeVisible()
})
