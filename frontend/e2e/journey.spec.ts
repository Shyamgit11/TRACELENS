import { randomUUID } from 'node:crypto'
import { type APIRequestContext, expect, test } from '@playwright/test'

/** One person, from creating an account to recording a cause. Nothing is mocked: the telemetry is
 *  synthetic, but it goes through the real API, database, workers and detector. */
const BUCKETS = 18
const services = { orders: ['payments'], payments: [] as string[] }

function windows(from: number, to: number, failing: boolean) {
  const items = []
  for (let ts = from; ts < to; ts += 10_000) {
    const histogram = Array<number>(BUCKETS).fill(0)
    histogram[failing ? 10 : 4] = 40
    histogram[failing ? 11 : 5] = 10
    items.push({ ts: new Date(ts).toISOString(), endpoint: 'POST /pay', request_count: 50, error_count: failing ? 25 : 0, latency_sum_ms: failing ? 35_000 : 3_500, latency_histogram: histogram })
  }
  return items
}

async function ingest(request: APIRequestContext, key: string, path: string, service: string, body: object) {
  const r = await request.post(`/api/v1/ingest/${path}`, { headers: { 'X-API-Key': key }, data: { batch_id: randomUUID(), service, simulated: true, ...body } })
  expect(r.status(), await r.text()).toBe(202)
}

test('from a new account to a recorded cause', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const email = `e2e-${randomUUID().slice(0, 8)}@example.com`
  const password = randomUUID()
  let key = ''

  await test.step('register', async () => {
    await page.goto('/register')
    await page.getByLabel('Name', { exact: true }).fill('Asha')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByLabel('Project name').fill('Journey')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByText('No service has sent data yet')).toBeVisible()
  })

  await test.step('sign out and in again', async () => {
    await page.getByRole('button', { name: 'Sign out' }).first().click()
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill('not-the-password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText('wrong')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByLabel('Project', { exact: true })).toHaveValue(/.+/)
  })

  await test.step('create a second project and an API key', async () => {
    await page.getByRole('link', { name: 'Settings', exact: true }).first().click()
    const form = page.locator('section', { has: page.getByRole('heading', { name: 'New project' }) })
    await form.getByLabel('Name').fill('Shop')
    await form.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByLabel('Project', { exact: true }).locator('option:checked')).toHaveText('Shop')
    const keys = page.locator('section', { has: page.getByRole('heading', { name: 'API keys' }) })
    await keys.getByLabel('Name').fill('Journey key')
    await keys.getByRole('button', { name: 'Create key' }).click()
    key = (await page.getByRole('dialog').locator('code').innerText()).trim()
    expect(key).toMatch(/^tl_/)
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('created the key Journey key')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(key)
  })

  await test.step('send telemetry and see it arrive', async () => {
    const now = Date.now()
    for (const [name, depends_on] of Object.entries(services)) {
      await ingest(request, key, 'heartbeats', name, { depends_on })
      await ingest(request, key, 'metrics', name, { items: windows(now - 25 * 60_000, now, false) })
    }
    await page.getByRole('link', { name: 'Command centre' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('All 2 services healthy')
    await expect(page.locator('canvas')).toBeVisible()
    await expect(page.getByText('Simulated').first()).toBeVisible()
  })

  await test.step('a failure opens one incident by itself', async () => {
    const link = page.locator('a', { hasText: 'High error rate on payments' }).first()
    const started = Date.now()
    while (!(await link.isVisible())) {
      expect(Date.now() - started, 'no incident after four minutes').toBeLessThan(240_000)
      const now = Date.now()
      for (const [name, depends_on] of Object.entries(services)) {
        await ingest(request, key, 'heartbeats', name, { depends_on })
        await ingest(request, key, 'metrics', name, { items: windows(now - 10_000, now - 1, true) })
      }
      await ingest(request, key, 'logs', 'payments', { items: [{ ts: new Date().toISOString(), level: 'ERROR', message: 'Connection refused by 10.0.0.5', attributes: { attempt: 1 } }] })
      await page.waitForTimeout(10_000)
    }
    await link.click()
    await expect(page.getByRole('heading', { name: 'High error rate on payments' })).toBeVisible()
  })

  await test.step('the investigation cites telemetry that can be opened', async () => {
    await expect(page.getByText('What happened, in order')).toBeVisible({ timeout: 120_000 })
    await page.getByRole('button', { name: /^Show evidence L/ }).first().click()
    const source = page.getByRole('region', { name: /^Source of L/ })
    await expect(source).toContainText('Connection refused by 10.0.0.5')
    await source.locator('summary').first().click()
    await expect(source.locator('pre').first()).toContainText('"attempt": 1')
  })

  await test.step('resolve it and record the cause', async () => {
    await page.getByRole('button', { name: 'Resolve', exact: true }).click()
    await page.getByLabel('Confirmed cause').fill('The database ran out of connections')
    await page.getByLabel('What fixed it').fill('Raised the pool limit')
    await page.getByRole('button', { name: 'Record cause' }).last().click()
    await expect(page.getByText('Resolved').first()).toBeVisible()
    await page.getByRole('link', { name: 'Incidents', exact: false }).first().click()
    await expect(page.getByRole('row', { name: /High error rate on payments/ })).toHaveCount(1)
    await page.getByRole('link', { name: 'Historical intelligence' }).click()
    await page.getByLabel('Describe a problem').fill('payments error rate')
    await expect(page.getByText('The database ran out of connections')).toBeVisible()
  })

  await test.step('no page floods the API', async () => {
    const requests: string[] = []
    page.on('request', (r) => r.url().includes('/api/v1/') && requests.push(r.url()))
    for (const name of ['Command centre', 'Infrastructure', 'Live telemetry', 'Incidents', 'AI investigator', 'Performance', 'Historical intelligence', 'Settings']) {
      await page.getByRole('link', { name, exact: false }).first().click()
      await page.waitForTimeout(3_000)
      expect(requests.length, `requests on ${name}`).toBeLessThan(40)
      requests.length = 0
    }
    await page.getByRole('link', { name: 'Incidents' }).first().click()
    await page.getByRole('link', { name: /High error rate/ }).first().click()
    requests.length = 0
    await page.waitForTimeout(8_000)
    expect(requests.length, 'requests on an open incident').toBeLessThan(40)
  })

  await test.step('the keyboard reaches everything', async () => {
    await page.keyboard.press('Control+k')
    await page.keyboard.type('infra')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/infrastructure/)
    await page.getByRole('button', { name: /orders/ }).first().focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'orders', level: 2 })).toBeVisible()
    await page.getByRole('button', { name: 'Flat map' }).click()
    await expect(page.locator('canvas')).toHaveCount(0)
  })
  expect(errors).toEqual([])
})
