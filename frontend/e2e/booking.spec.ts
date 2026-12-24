import { readFile } from 'node:fs/promises'

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'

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

async function bookingOf(request: APIRequestContext, eventTypeId: string) {
  const res = await request.get('/api/bookings')
  const bookings: { id: string; eventTypeId: string; createdAt: string }[] = await res.json()
  return bookings.find((b) => b.eventTypeId === eventTypeId)!
}

const slotButtons = (page: Page) => page.getByRole('button', { name: /^\d{2}:\d{2}$/ })

// The first slot on the page by its day and time: other days have the same times.
async function firstShownSlot(page: Page) {
  const day = (await page.locator('button[aria-pressed="true"]').getAttribute('aria-label'))!
  const time = (await slotButtons(page).first().textContent())!
  // Found only while the page lists the times of this very day.
  const slot = page
    .locator('body')
    .filter({ has: page.getByText(day, { exact: true }) })
    .getByRole('button', { name: time, exact: true })
  // A locator that finds nothing would pass the check that the slot is gone.
  await expect(slot).toHaveCount(1)
  return { time, slot }
}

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

  const booking = await bookingOf(request, id)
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

  const { time, slot } = await firstShownSlot(page)
  await slotButtons(page).first().click()
  await fillGuest(page)
  await page.getByRole('button', { name: 'Записаться' }).click()

  await expect(page.getByRole('heading', { name: 'Вы записаны' })).toBeVisible()
  await expect(page.getByText('Знакомство')).toBeVisible()
  await expect(page.getByText(new RegExp(`^${time} – `))).toBeVisible()

  // The booked slot is gone for the next guest.
  await page.goto(`/book/${id}`)
  await expect(slotButtons(page).first()).toBeVisible()
  await expect(slot).toHaveCount(0)
})

test('гость видит понятную ошибку, если слот заняли', async ({ page, request }) => {
  const id = await createEventType(request, 'Консультация')
  const { start } = await firstSlot(request, id)
  await page.goto(`/book/${id}`)

  const { slot } = await firstShownSlot(page)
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
  await expect(slot).toHaveCount(0)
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

// Books the first free slot of a new event type and opens the owner's list at that meeting.
async function openUpcomingWithBooking(page: Page, request: APIRequestContext) {
  const title = `Отмена ${Date.now().toString(36)}`
  const id = await createEventType(request, title)
  await page.goto(`/book/${id}`)
  const time = (await slotButtons(page).first().textContent())!
  const { start } = await firstSlot(request, id)
  const booked = await request.post('/api/bookings', {
    data: { eventTypeId: id, start, guestName: 'Иван Петров', guestEmail: 'ivan@example.com' },
  })
  expect(booked.status()).toBe(201)

  await page.goto('/admin/bookings')
  const row = page.getByRole('row', { name: new RegExp(title) })
  return { id, title, time, row }
}

const cancelDialog = (page: Page) => page.getByRole('dialog', { name: 'Отменить встречу?' })

test('владелец отменяет встречу, и гость снова видит это время', async ({ page, request }) => {
  const { id, title, time, row } = await openUpcomingWithBooking(page, request)

  const day = (await row.getByRole('cell').first().textContent())!
  const open = row.getByRole('button', { name: /^Отменить/ })
  await expect(open).toHaveAccessibleName(`Отменить встречу: Иван Петров, ${day}, ${time}`)
  // Read before the dialog is open: it covers the list and names the zone itself.
  const zone = (await page.getByText(/^Время указано по часовому поясу/).textContent())!

  await open.press('Enter')
  const dialog = cancelDialog(page)
  await expect(dialog).toContainText(title)
  await expect(dialog).toContainText(day)
  await expect(dialog).toContainText(`${time} – `)
  await expect(dialog).toContainText(zone)
  await expect(dialog).toContainText('Иван Петров')
  await expect(dialog).toContainText('ivan@example.com')
  await dialog.getByRole('button', { name: 'Отменить встречу' }).press('Enter')

  await expect(dialog).toBeHidden()
  await expect(row).toHaveCount(0)

  await page.goto(`/book/${id}`)
  await expect(slotButtons(page).first()).toHaveText(time)
})

test('закрытие диалога без подтверждения оставляет встречу в списке', async ({ page, request }) => {
  const { row } = await openUpcomingWithBooking(page, request)
  const open = row.getByRole('button', { name: /^Отменить/ })
  const dialog = cancelDialog(page)

  await open.press('Enter')
  await dialog.getByRole('button', { name: 'Не отменять' }).press('Enter')
  await expect(dialog).toBeHidden()

  await open.click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await page.reload()
  await expect(row).toBeVisible()
})

test('владелец видит, что отменить не удалось', async ({ page, request }) => {
  const { row } = await openUpcomingWithBooking(page, request)
  let requests = 0
  let fail = () => {}
  const held = new Promise<void>((resolve) => (fail = resolve))
  await page.route('**/api/bookings/*', async (route) => {
    requests++
    await held
    await route.fulfill({ status: 500, json: { message: 'Внутренняя ошибка сервера' } })
  })

  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  const confirm = dialog.getByRole('button', { name: 'Отменить встречу' })
  await confirm.click()

  // While the request is on its way there is nothing to press twice.
  await expect(confirm).toHaveAttribute('data-loading', 'true')
  await expect(confirm).toBeDisabled()
  // Nor can the dialog be dismissed: a failure would go unseen.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  fail()

  await expect(dialog.getByText('Не удалось отменить встречу')).toBeVisible()
  await expect(row).toHaveCount(1)
  expect(requests).toBe(1)

  // No answer at all reads the same way.
  await page.unroute('**/api/bookings/*')
  await page.route('**/api/bookings/*', (route) => route.abort())
  await dialog.getByRole('button', { name: 'Не отменять' }).click()
  await row.getByRole('button', { name: /^Отменить/ }).click()
  await expect(dialog.getByText('Не удалось отменить встречу')).toHaveCount(0)
  await confirm.click()
  await expect(dialog.getByText('Не удалось отменить встречу')).toBeVisible()
  await expect(row).toHaveCount(1)
})

test('без сети владелец видит, что отменить не удалось', async ({ page, request }) => {
  const { row } = await openUpcomingWithBooking(page, request)
  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  await expect(dialog).toBeVisible()
  await page.context().setOffline(true)

  await dialog.getByRole('button', { name: 'Отменить встречу' }).click()

  await expect(dialog.getByText('Не удалось отменить встречу')).toBeVisible()
  await expect(row).toHaveCount(1)
})

test('отменённая встреча пропадает, даже если список не перезагрузился', async ({
  page,
  request,
}) => {
  const { row } = await openUpcomingWithBooking(page, request)
  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  await expect(dialog).toBeVisible()
  await page.route('**/api/bookings', (route) => route.abort())

  await dialog.getByRole('button', { name: 'Отменить встречу' }).click()

  await expect(dialog).toBeHidden()
  await expect(row).toHaveCount(0)
})

test('старый ответ перезагрузки не возвращает отменённую встречу', async ({ page, request }) => {
  const { title, row } = await openUpcomingWithBooking(page, request)
  await expect(row).toBeVisible()

  // The first reload reads the list now and answers only after the cancellation. The later ones
  // get no answer: a fresh list must not hide what the stale one did.
  let reloads = 0
  let staleList = ''
  let answerStale = async () => {}
  await page.route('**/api/bookings', async (route) => {
    if (++reloads > 1) return
    const response = await route.fetch()
    answerStale = () => route.fulfill({ response })
    staleList = await response.text()
  })
  // Coming back to the tab shows the cached list and reloads it.
  await page.getByRole('tab', { name: 'Типы событий' }).click()
  await page.getByRole('tab', { name: 'Предстоящие встречи' }).click()
  await expect.poll(() => staleList).toContain(title)

  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  await dialog.getByRole('button', { name: 'Отменить встречу' }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toHaveCount(0)

  await answerStale()
  // There is nothing to wait for when nothing changes: give the page time to show the answer.
  await page.waitForTimeout(500)
  await expect(row).toHaveCount(0)
})

// Confirms the dialog of a meeting that was cancelled elsewhere while the dialog was open.
async function confirmStaleCancel(
  page: Page,
  request: APIRequestContext,
  id: string,
  row: Locator,
) {
  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  await expect(dialog).toBeVisible()

  const booking = await bookingOf(request, id)
  expect((await request.delete(`/api/bookings/${booking.id}`)).status()).toBe(204)

  await dialog.getByRole('button', { name: 'Отменить встречу' }).click()

  await expect(dialog).toBeHidden()
}

const alreadyCancelled = (page: Page) =>
  page.getByText('Бронирование не найдено: возможно, оно уже отменено')

test('владелец узнаёт, что встречу уже отменили', async ({ page, request }) => {
  const { id, row } = await openUpcomingWithBooking(page, request)

  await confirmStaleCancel(page, request, id, row)

  await expect(alreadyCancelled(page)).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('сообщение об отменённой встрече видно и при пустом списке', async ({ page, request }) => {
  const { id, row } = await openUpcomingWithBooking(page, request)
  await expect(row).toBeVisible()
  // The calendar is shared with the other tests: only a stubbed list can come back empty.
  await page.route('**/api/bookings', (route) => route.fulfill({ json: [] }))

  await confirmStaleCancel(page, request, id, row)

  await expect(page.getByText('Предстоящих встреч нет')).toBeVisible()
  await expect(alreadyCancelled(page)).toBeVisible()
})

test('предупреждение об отменённой встрече исчезает при следующей отмене', async ({
  page,
  request,
}) => {
  const other = await openUpcomingWithBooking(page, request)
  const { id, row } = await openUpcomingWithBooking(page, request)
  await confirmStaleCancel(page, request, id, row)
  await expect(alreadyCancelled(page)).toBeVisible()

  await other.row.getByRole('button', { name: /^Отменить/ }).click()

  await expect(cancelDialog(page)).toBeVisible()
  await expect(alreadyCancelled(page)).toHaveCount(0)
})

test('сообщение об отменённой встрече не теряется, если список вернул ошибку', async ({
  page,
  request,
}) => {
  const { id, row } = await openUpcomingWithBooking(page, request)
  await expect(row).toBeVisible()
  await page.route('**/api/bookings', (route) =>
    route.fulfill({ status: 500, json: { message: 'Внутренняя ошибка сервера' } }),
  )

  await confirmStaleCancel(page, request, id, row)

  await expect(page.getByText('Не удалось загрузить встречи')).toBeVisible()
  await expect(alreadyCancelled(page)).toBeVisible()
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

test('закрывающийся диалог не отменяет встречу', async ({ page, request }) => {
  const { row } = await openUpcomingWithBooking(page, request)
  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  const deletes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'DELETE') deletes.push(r.url())
  })

  await dialog.getByRole('button', { name: 'Не отменять' }).click()
  // Not a click(): it would wait for the dialog to stop moving, and by then it is gone.
  await dialog.getByRole('button', { name: 'Отменить встречу' }).dispatchEvent('click')

  await expect(dialog).toBeHidden()
  expect(deletes).toEqual([])
})

// The closing animation is too short to poll for: from now on, note every change that leaves
// the dialog on the page without one of the texts.
async function noteDialogWithout(dialog: Locator, texts: string[]) {
  await dialog.evaluate((node, texts) => {
    // Through the node: the e2e code is type-checked without the DOM globals.
    const { body, defaultView } = node.ownerDocument
    new defaultView!.MutationObserver(() => {
      if (node.isConnected && !texts.every((text) => node.textContent?.includes(text))) {
        body.dataset.dialogWithoutText = node.textContent ?? ''
      }
    }).observe(body, { childList: true, subtree: true, characterData: true })
  }, texts)
}

test('данные встречи остаются в диалоге, пока он не исчезнет', async ({ page, request }) => {
  const { title, time, row } = await openUpcomingWithBooking(page, request)
  const day = (await row.getByRole('cell').first().textContent())!
  const meeting = [title, day, `${time} – `, 'Иван Петров', 'ivan@example.com']
  await row.getByRole('button', { name: /^Отменить/ }).click()
  const dialog = cancelDialog(page)
  for (const text of meeting) await expect(dialog).toContainText(text)

  await noteDialogWithout(dialog, meeting)
  await dialog.getByRole('button', { name: 'Не отменять' }).click()

  await expect(dialog).toBeHidden()
  await expect(page.locator('body')).not.toHaveAttribute('data-dialog-without-text')
})

test('ошибка отмены остаётся в закрывающемся диалоге и не переходит в следующий', async ({
  page,
  request,
}) => {
  const { row } = await openUpcomingWithBooking(page, request)
  await page.route('**/api/bookings/*', (route) =>
    route.fulfill({ status: 500, json: { message: 'Внутренняя ошибка сервера' } }),
  )
  const open = row.getByRole('button', { name: /^Отменить/ })
  await open.click()
  const dialog = cancelDialog(page)
  await dialog.getByRole('button', { name: 'Отменить встречу' }).click()
  const failure = 'Не удалось отменить встречу'
  await expect(dialog).toContainText(failure)

  await noteDialogWithout(dialog, [failure])
  await dialog.getByRole('button', { name: 'Не отменять' }).click()

  await expect(dialog).toBeHidden()
  const body = page.locator('body')
  await expect(body).not.toHaveAttribute('data-dialog-without-text')

  // Not even for a moment while the next dialog opens.
  await body.evaluate((node, failure) => {
    new node.ownerDocument.defaultView!.MutationObserver(() => {
      if (node.textContent?.includes(failure)) node.dataset.staleFailure = 'true'
    }).observe(node, { childList: true, subtree: true, characterData: true })
  }, failure)
  await open.click()

  await expect(dialog.getByRole('button', { name: 'Не отменять' })).toBeFocused()
  await expect(body).not.toHaveAttribute('data-stale-failure')
})
