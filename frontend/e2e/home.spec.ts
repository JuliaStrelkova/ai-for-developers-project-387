import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test('описывает сервис', async ({ page }) => {
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible()
  await expect(page.getByText('Быстрая запись на звонок')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Возможности' })).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(3)
})

test('кнопка «Записаться» ведёт на страницу записи', async ({ page }) => {
  await page.getByRole('main').getByRole('link', { name: 'Записаться' }).click()
  await expect(page).toHaveURL('/book')
  await expect(page.getByRole('heading', { name: 'Выберите тип события' })).toBeVisible()
})

test('шапка ведёт на запись и в админку', async ({ page }) => {
  const header = page.getByRole('banner')

  await header.getByRole('link', { name: 'Записаться' }).click()
  await expect(page).toHaveURL('/book')

  await header.getByRole('link', { name: 'Админка' }).click()
  await expect(page).toHaveURL('/admin')
  await expect(page.getByRole('heading', { name: 'Админка' })).toBeVisible()

  await header.getByRole('link', { name: 'Calendar' }).click()
  await expect(page).toHaveURL('/')
})
