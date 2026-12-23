import { readFile } from 'node:fs/promises'

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// Bookings of every event type share one calendar on the shared in-memory backend:
// run these one by one so one test does not take the slot another is about to book.
test.describe.configure({ mode: 'serial' })

async function createEventType(request: APIRequestContext, title: string, description = '') {
  const id = `book-${Date.now().toString(36)}-${test.info().workerIndex}`
  const res = await request.post('/api/event-types', {
    data: { id, title, description, durationMinutes: 30 },
  })
  expect(res.status()).toBe(201)
  return id
}

async function firstSlot(request: APIRequestContext, id: string) {
  const res = await request.get(`/api/event-types/${id}/slots`)
  const slots: { start: string; end: string }[] = await res.json()
  return slots[0]
}

const slotButtons = (page: Page) => page.getByRole('button', { name: /^\d{2}:\d{2}$/ })

async function fillGuest(page: Page) {
  await page.getByLabel('Имя').fill('Иван Петров')
  await page.getByLabel('Email').fill('ivan@example.com')
  await page.getByLabel('Комментарий').fill('Обсудим проект')
}

async function bookFirstSlot(page: Page, id: string) {
  await page.goto(`/book/${id}`)
  await slotButtons(page).first().click()
  await fillGuest(page)
  await page.getByRole('button', { name: 'Записаться' }).click()
  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toBeVisible()
}

const addToCalendar = (page: Page) => page.getByRole('button', { name: 'Добавить в календарь' })

async function downloadCalendarFile(page: Page, press = () => addToCalendar(page).click()) {
  const downloading = page.waitForEvent('download')
  await press()
  const download = await downloading
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') }
}

// The value of an iCalendar property as a calendar app reads it: folded lines joined.
function property(ics: string, name: string): string | undefined {
  const lines = ics.replace(/\r\n[ \t]/g, '').split('\r\n')
  return lines.find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1)
}

const unescapeText = (value: string) =>
  value.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c))

// '20261228T070000Z' as a moment in time.
function instant(value: string | undefined): number {
  const iso = value?.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
  return Date.parse(iso ?? '')
}

test('гость скачивает встречу файлом календаря', async ({ page, request }) => {
  const id = await createEventType(request, 'Звонок о проекте')
  const slot = await firstSlot(request, id)
  const owner: { name: string } = await (await request.get('/api/owner')).json()
  await bookFirstSlot(page, id)

  const file = await downloadCalendarFile(page)

  expect(file.name).toBe(`${id}.ics`)
  expect(instant(property(file.text, 'DTSTART'))).toBe(Date.parse(slot.start))
  expect(instant(property(file.text, 'DTEND'))).toBe(Date.parse(slot.end))
  expect(unescapeText(property(file.text, 'SUMMARY')!)).toBe(`Звонок о проекте — ${owner.name}`)
  // The event type has no description, so the file has no empty one.
  expect(file.text).not.toContain('DESCRIPTION')

  const bookings: { id: string; eventTypeId: string; createdAt: string }[] = await (
    await request.get('/api/bookings')
  ).json()
  const booking = bookings.find((b) => b.eventTypeId === id)!
  expect(property(file.text, 'UID')).toBe(booking.id)
  // iCalendar has no fractions of a second.
  expect(instant(property(file.text, 'DTSTAMP'))).toBe(
    Math.floor(Date.parse(booking.createdAt) / 1000) * 1000,
  )

  // The guest stays on the confirmation and can get the same meeting again, from the keyboard too.
  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Записаться на другое событие' })).toBeVisible()
  const again = await downloadCalendarFile(page, () => addToCalendar(page).press('Enter'))
  expect(again).toEqual(file)
})

test('описание в файле календаря читается как исходное', async ({ page, request }) => {
  // Cyrillic is 2 bytes a character and the emoji is 4: a line cut by bytes alone would tear them.
  const description = [
    'Обсудим проект, сроки; пути вида C:\\new\\notes и всё, что накопилось за прошедшее время.',
    'Вторая строка: ' + '🚀 запуск '.repeat(12),
  ].join('\n')
  const id = await createEventType(request, 'Планирование, запуск; итоги', description)
  await bookFirstSlot(page, id)

  const { text } = await downloadCalendarFile(page)

  expect(unescapeText(property(text, 'DESCRIPTION')!)).toBe(description)
  // Unescaped ',' and ';' would read the same here, but not in a calendar.
  expect(property(text, 'SUMMARY')).toContain('Планирование\\, запуск\\; итоги')
  expect(property(text, 'DESCRIPTION')).toContain('проект\\, сроки\\; пути')
  const lines = text.split('\r\n')
  expect(lines.filter((line) => /[\r\n]/.test(line))).toEqual([])
  expect(lines.filter((line) => Buffer.byteLength(line) > 75)).toEqual([])
})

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
  const { start } = await firstSlot(request, id)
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
