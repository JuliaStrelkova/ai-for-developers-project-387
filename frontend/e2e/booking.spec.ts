import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// Bookings of every event type share one calendar on the shared in-memory backend:
// run these one by one so one test does not take the slot another is about to book.
test.describe.configure({ mode: 'serial' })

async function createEventType(request: APIRequestContext, title: string) {
  const id = `book-${Date.now().toString(36)}-${test.info().workerIndex}`
  const res = await request.post('/api/event-types', {
    data: { id, title, description: '', durationMinutes: 30 },
  })
  expect(res.status()).toBe(201)
  return id
}

async function firstSlotStart(request: APIRequestContext, id: string): Promise<string> {
  const res = await request.get(`/api/event-types/${id}/slots`)
  const slots: { start: string }[] = await res.json()
  return slots[0].start
}

const slotButtons = (page: Page) => page.getByRole('button', { name: /^\d{2}:\d{2}$/ })

async function fillGuest(page: Page) {
  await page.getByLabel('Имя').fill('Иван Петров')
  await page.getByLabel('Email').fill('ivan@example.com')
  await page.getByLabel('Комментарий').fill('Обсудим проект')
}

test('гость записывается на слот', async ({ page, request }) => {
  const id = await createEventType(request, 'Знакомство')
  await page.goto(`/book/${id}`)

  const time = (await slotButtons(page).first().textContent())!
  await slotButtons(page).first().click()
  await fillGuest(page)
  await page.getByRole('button', { name: 'Записаться' }).click()

  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toBeVisible()
  await expect(page.getByText('Знакомство')).toBeVisible()
  await expect(page.getByText(new RegExp(`^${time} – `))).toBeVisible()

  // The booked time is gone for the next guest.
  await page.goto(`/book/${id}`)
  await expect(slotButtons(page).first()).toBeVisible()
  await expect(slotButtons(page).filter({ hasText: new RegExp(`^${time}$`) })).toHaveCount(0)
})

test('гость видит понятную ошибку, если слот заняли', async ({ page, request }) => {
  const id = await createEventType(request, 'Консультация')
  const start = await firstSlotStart(request, id)
  await page.goto(`/book/${id}`)

  const time = (await slotButtons(page).first().textContent())!
  await slotButtons(page).first().click()
  await fillGuest(page)

  // Another guest takes the same time while this one fills the form.
  const taken = await request.post('/api/bookings', {
    data: { eventTypeId: id, start, guestName: 'Другой гость', guestEmail: 'other@example.com' },
  })
  expect(taken.status()).toBe(201)

  await page.getByRole('button', { name: 'Записаться' }).click()

  await expect(page.getByText('Это время уже занято — выберите другое')).toBeVisible()
  await expect(page).toHaveURL(`/book/${id}`)
  await expect(slotButtons(page).first()).toBeVisible()
  await expect(slotButtons(page).filter({ hasText: new RegExp(`^${time}$`) })).toHaveCount(0)
})

test('форма проверяет имя и email', async ({ page, request }) => {
  const id = await createEventType(request, 'Проверка формы')
  await page.goto(`/book/${id}`)
  await slotButtons(page).first().click()

  await page.getByLabel('Email').fill('not-an-email')
  await page.getByRole('button', { name: 'Записаться' }).click()

  await expect(page.getByText('Укажите имя')).toBeVisible()
  await expect(page.getByText('Укажите email')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toHaveCount(0)
})

test('владелец видит запись гостя в предстоящих встречах', async ({ page, request }) => {
  const title = `Разбор ${Date.now().toString(36)}`
  const id = await createEventType(request, title)
  await page.goto(`/book/${id}`)

  const time = (await slotButtons(page).first().textContent())!
  await slotButtons(page).first().click()
  await fillGuest(page)
  await page.getByRole('button', { name: 'Записаться' }).click()
  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toBeVisible()

  await page.getByRole('banner').getByRole('link', { name: 'Админка' }).click()
  await page.getByRole('tab', { name: 'Предстоящие встречи' }).click()
  await expect(page).toHaveURL('/admin/bookings')

  const row = page.getByRole('row', { name: new RegExp(title) })
  await expect(row).toContainText(new RegExp(`${time} – `))
  await expect(row).toContainText('Иван Петров')
  await expect(row).toContainText('ivan@example.com')
  await expect(row).toContainText('Обсудим проект')
})
