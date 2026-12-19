import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
const clip = process.env.VIDEO_FIXTURE
assert.ok(clip, 'VIDEO_FIXTURE is required')
const url = base + '/assets/portrait-test.html'
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  const errors = []
  const leaks = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() === 'error' && !/TensorFlow Lite|INFO:/.test(msg.text())) errors.push(msg.text())
  })
  page.on('request', req => {
    if (req.url().startsWith('http') && new URL(req.url()).origin !== new URL(url).origin) leaks.push(req.url())
  })
  await page.goto(url)
  await page.getByText('情绪流图').waitFor()
  assert.equal(await page.locator('.chart').count(), 0)
  await page.locator('input[type=file]').setInputFiles(clip)
  assert.equal(await page.evaluate(() => document.querySelector('video').muted), false)
  // Imported video plays with sound; if the browser blocks sound autoplay, click play once.
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return (v && !v.paused) || document.querySelector('.tag')?.textContent === '请点击播放'
  }, null, { timeout: 30000 })
  if (await page.evaluate(() => document.querySelector('video').paused)) {
    await page.getByRole('button', { name: '播放视频' }).click()
  }
  await page.locator('.box').first().waitFor({ timeout: 30000 })
  assert.equal(await page.locator('[role=alert]').count(), 0)
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 1.5, null, { timeout: 20000 })
  await page.locator('.chart').waitFor({ timeout: 20000 })
  assert.equal(await page.locator('.chart path').count(), 7)
  assert.equal(await page.locator('.chart .band-labels text').count() > 0, true)
  assert.equal(await page.evaluate(() => document.querySelector('video').style.transform || getComputedStyle(document.querySelector('video')).transform), 'none')
  const before = await page.locator('.chart path').first().getAttribute('d')
  await page.waitForFunction(prev => document.querySelector('.chart path')?.getAttribute('d') !== prev, before, { timeout: 10000 })
  const scores = (await page.locator('.row > span').allTextContents()).map(parseFloat)
  assert.equal(scores.length, 7)
  assert.ok(Math.abs(scores.reduce((a, b) => a + b, 0) - 100) < 0.5)
  await page.screenshot({ path: 'test-results/portrait-test-video.png', fullPage: true })

  await page.getByRole('button', { name: '暂停视频' }).click()
  await page.getByText('已暂停').waitFor()
  const pausedTime = await page.evaluate(() => document.querySelector('video').currentTime)
  await page.waitForTimeout(500)
  assert.ok(Math.abs(await page.evaluate(() => document.querySelector('video').currentTime) - pausedTime) < 0.05)

  await page.locator('.seek').evaluate(el => {
    el.value = '0'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  assert.equal(await page.locator('.box, .best, .caption, .chart').count(), 0)
  assert.equal(await page.locator('.segment').count(), 0)
  assert.ok((await page.locator('.row > span').allTextContents()).every(text => text === '—'))
  await page.getByRole('button', { name: '播放视频' }).click()
  await page.waitForFunction(() => document.querySelector('.chart')?.querySelectorAll('path').length === 7, null, { timeout: 20000 })
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 1, null, { timeout: 20000 })
  await page.getByRole('button', { name: '静音' }).click()
  assert.equal(await page.evaluate(() => document.querySelector('video').muted), true)
  if (process.env.EXPECT_SPEECH) {
    await page.locator('.voice-label').waitFor({timeout:8000})
    await page.getByText(/发声时段汇总/).first().waitFor({timeout:8000})
    await page.getByText('关闭音轨分析').click()
    assert.equal(await page.locator('.voice-label').count(),0)
    await page.getByText('开启音轨分析').click()
    await page.locator('.voice-label').waitFor({timeout:8000})
    await page.getByText('声画融合分数').waitFor()
  }
  await page.getByRole('button', { name: '开启声音' }).click()
  assert.equal(await page.evaluate(() => document.querySelector('video').muted), false)
  await page.getByRole('button', { name: '关闭视频' }).click()
  await page.getByText('开启摄像头', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.querySelector('video').muted), true)
  assert.equal(await page.locator('video').evaluate(v => v.hasAttribute('src')), false)
  assert.deepEqual(leaks, [])
  assert.deepEqual(errors, [])
  console.log('PASS video import, local analysis, emotion stream chart, pause, seek, close')
} finally {
  await browser.close()
}
