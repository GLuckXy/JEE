// Run only against the isolated local-speech test instance. Real TTS calls use synthetic prompts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const live = process.env.AUDIT_LOCAL_TTS === '1'
assert.ok(live, 'Start the isolated local-speech backend on 8097 and opt in with AUDIT_LOCAL_TTS=1')
const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 5197, strictPort: true, open: false,
    proxy: { '/api': { target: 'http://127.0.0.1:8097', changeOrigin: true } } }, logLevel: 'error' })
const origin = 'http://127.0.0.1:5197'
const output = new URL('../test-results/tts-latency/', import.meta.url)
const short = '你好，请介绍你负责的项目。'
const long = '请从简历中挑选一个你亲自参与的项目，介绍你负责的核心功能，说明你在开发过程中遇到的一个具体问题，当时是怎样定位原因的，最终采用了什么解决方案，又通过什么方式验证了改进效果？'
const rows = []
let browser, calls = 0
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  const account = 'sp' + randomUUID().replaceAll('-', '').slice(0, 10), password = 'Audit9-' + randomUUID()
  const signup = await page.request.post(origin + '/api/auth/register', { data: { account, password, nickname: '播报延时测试' } })
  assert.ok(signup.ok(), `Registration HTTP ${signup.status()}`)
  await page.goto(origin + '/#/login')
  await page.getByLabel('账号', { exact: true }).fill(account)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: /登录面序/ }).click()
  await page.waitForURL(url => !url.hash.startsWith('#/login'))
  let turn
  await page.route('**/api/formal-interviews**', route => {
    const options = { roles: [{ id: 1, name: 'Java 后端', skills: [] }], resumes: [{ id: 'r1', label: '合成简历' }],
      projects: [{ id: 'p1', name: '示例项目', resumeId: 'r1' }], asrReady: true, modelReady: true }
    const session = { id: 'tts-fixture', state: 'READY', roleId: 1, resumeId: 'r1', interviewerStyle: 'balanced',
      remainingMillis: 600000, serverTime: Date.now(), turn }
    return route.fulfill({ json: { code: 'OK', message: 'ok', data: route.request().url().endsWith('/options') ? options : session } })
  })
  page.on('request', request => { if (request.url().endsWith('/api/voice/speech')) calls++ })
  const status = page.waitForResponse('**/api/voice/status')
  await page.goto(origin + '/#/formal')
  assert.equal((await (await status).json()).data.ttsConfigured, true)
  await page.evaluate(() => {
    performance.clearResourceTimings()
    window.playingTimes = []
    document.addEventListener('playing', e => {
      if (e.target.matches('audio[aria-label="面试官提问录音"]')) window.playingTimes.push(performance.now())
    }, true)
    document.addEventListener('click', e => {
      if (e.target.closest('button')?.innerText.includes('重新播报')) window.replayAt = performance.now()
    }, true)
  })
  const player = page.getByLabel('面试官提问录音')
  const button = name => page.getByRole('button', { name, exact: true })
  const prompts = process.env.AUDIT_TTS_SERIES === '1'
    ? Array.from({length:20}, (_,i) => '第' + (i+1) + '题，' + (i%2 ? long : short))
    : [short, long, short, short, long, long, short]
  for (const [i,text] of prompts.entries()) {
    turn = { id: `prompt-${i}`, text, deadlineAt: 0, uploadBy: 0 }
    const response = page.waitForResponse('**/api/voice/speech', { timeout: 77000 })
    if (!i) await button('检查麦克风并开始').click()
    else {
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '刷新状态' }).click()
    }
    const result = await response
    assert.equal(result.status(), 200, `TTS HTTP ${result.status()}`)
    await page.waitForFunction(i => window.playingTimes.length > i, i)
    await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0)
    const metrics = await page.evaluate(i => {
      const entries = performance.getEntriesByType('resource')
      const ready = entries.filter(e => /\/api\/formal-interviews(\/tts-fixture)?$/.test(e.name)).at(-1)
      const audio = entries.filter(e => e.name.endsWith('/api/voice/speech')).at(-1)
      const playing = window.playingTimes[i]
      const ms = Math.round
      return { readyToPlay: ms(playing - ready.responseEnd), requestMs: ms(audio.responseEnd - audio.startTime),
        firstByteMs: ms(audio.responseStart - audio.startTime), afterDownloadMs: ms(playing - audio.responseEnd),
        durationMs: ms(document.querySelector('audio').duration*1000) }
    }, i)
    assert.equal(calls, i+1)
    assert.ok(metrics.readyToPlay >= 0 && metrics.requestMs > 0 && metrics.durationMs > 0)
    const row = { sample: !i ? 'first' : text === short ? 'short' : 'long', chars: text.length, ...metrics }
    console.log(JSON.stringify(row))
    rows.push(row)
  }
  await button('重新播报').click()
  await page.waitForFunction(n => window.playingTimes.length > n, prompts.length)
  const replayMs = await page.evaluate(() => Math.round(window.playingTimes.at(-1) - window.replayAt))
  assert.ok(Number.isFinite(replayMs) && replayMs >= 0)
  assert.equal(calls, prompts.length)
  console.log({ replayMs, calls })
  await mkdir(output, {recursive:true})
  await writeFile(new URL('latest.json', output), JSON.stringify({ rows, replayMs, calls }, null, 2))
} finally {
  await browser?.close()
  await server.close()
}
