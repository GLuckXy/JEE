import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Offline calibration fixture only. No backend, model account or student records required.
const pageUrl = new URL('../../docs/formal-scoring-demo.html', import.meta.url)
const bank = JSON.parse(await readFile(new URL('../../backend/src/main/resources/teaching/four-role-core-bank.json', import.meta.url)))
const question = bank['核心题目'].find(q => q['题目ID'] === 'JAVA-01')
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true })
try {
  const page = await browser.newPage({ acceptDownloads: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.goto(pageUrl.href)
  assert.equal(await page.locator('.question').innerText(), question['题目'])
  for (const [id, result] of Object.entries({ direct: '86.1 分', natural: '86.1 分', alternative: '86.1 分',
    follow: '86.1 分', partial: '84.0 分', missing: '81.9 分', wrong: '71.1 分', pending: '暂缓定分' })) {
    await page.locator(`[data-id=${id}]`).click()
    assert.equal(await page.locator('#total').innerText(), result, id)
  }
  console.log('PASS 8 pre-labelled examples for JAVA-01')
  // Independently expand this fixed example: base 59.75 + 3.75 per T half-unit,
  // 25/12 per S half-unit and 0.75 per C half-unit. Any pending item blocks a total.
  const counts = await page.evaluate(() => {
    const states = ['missing', 'wrong', 'partial', 'met', 'pending']
    const keys = ['T1', 'T2', 'S1', 'S2', 'C1', 'C2']
    const counts = { scored: 0, pending: 0 }
    for (let row = 0; row < 5 ** 6; row++) {
      const indexes = keys.map((_,i) => Math.floor(row / (5 ** i)) % 5)
      const marks = Object.fromEntries(keys.map((key,i) => [key, states[indexes[i]]]))
      const [a,b,c,d,e,f] = indexes.map(i => [0,0,1,2,0][i])
      const expected = indexes.includes(4) ? null : Math.round((717 + 45*(a+b) + 25*(c+d) + 9*(e+f))*10/12)
      const actual = evaluate(marks).tenths
      if (actual !== expected) throw new Error(`row ${row}: ${actual} != ${expected}`)
      counts[expected === null ? 'pending' : 'scored']++
    }
    return counts
  })
  assert.deepEqual(counts, { scored: 4096, pending: 11529 })
  console.log('PASS all 15625 combinations', counts)
  await page.locator('[data-id=follow]').click()
  await page.selectOption('#S2', 'partial')
  const saved = page.waitForEvent('download')
  await page.locator('#save').click()
  const file = await saved
  const snapshot = JSON.parse(await readFile(await file.path()))
  assert.equal(snapshot.marks.S2, 'partial')
  await page.reload()
  const load = data => page.setInputFiles('#load', { name: 'snapshot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await load({ ...snapshot, marks: Object.fromEntries(Object.entries(snapshot.marks).reverse()) })
  await page.getByText(/已载入六项判定/).waitFor()
  assert.equal(await page.locator('#total').innerText(), '84.0 分')
  await load({ ...snapshot, version: 'previous' })
  await page.getByText(/无法载入/).waitFor()
  assert.equal(await page.locator('#total').innerText(), '84.0 分')
  console.log('PASS reload, reordered fields and incompatible version')
  for (const width of [1280,390]) {
    await page.setViewportSize({ width, height: 900 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
