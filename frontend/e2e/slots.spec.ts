import { expect, test } from '@playwright/test'

test('гость видит свободные слоты типа события', async ({ page, request }) => {
  // The backend keeps state in memory for the whole run, so the id is unique per test.
  const id = `slots-${Date.now().toString(36)}-${test.info().workerIndex}`
  const created = await request.post('/api/event-types', {
    data: { id, title: 'Консультация', description: 'Отвечу на вопросы', durationMinutes: 60 },
  })
  expect(created.status()).toBe(201)

  await page.goto(`/book/${id}`)

  await expect(page.getByRole('heading', { name: 'Консультация' })).toBeVisible()
  await expect(page.getByText('Europe/Moscow (UTC+3)')).toBeVisible()

  // The first bookable day of the window is selected. The real clock decides which day that is,
  // so the test reads it from the page rather than computing it.
  const selectedDay = page.locator('button[aria-pressed="true"][aria-label]')
  await expect(selectedDay).toHaveCount(1)
  const dayLabel = await selectedDay.getAttribute('aria-label')
  await expect(page.getByText(dayLabel!, { exact: true })).toBeVisible()

  // Weekend days of the window are never bookable.
  const disabledDays = page.locator('button[aria-label]:disabled')
  await expect(disabledDays.filter({ hasText: /./ })).not.toHaveCount(0)

  // Slots of a 60-minute type sit on the 30-minute grid within 09:00–18:00.
  const slots = page.getByRole('button', { name: /^\d{2}:\d{2}$/ })
  const times = await slots.allTextContents()
  expect(times.length).toBeGreaterThan(0)
  for (const t of times) {
    expect(t).toMatch(/^(09|1[0-7]):(00|30)$/)
  }

  // Picking a slot opens the guest form for that time.
  const time = times[0]
  await slots.first().click()
  await expect(page.getByLabel('Имя')).toBeVisible()
  await expect(page.getByText(new RegExp(`^${time} – `))).toBeVisible()
})
