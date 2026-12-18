import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'

const base = process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'msedge', headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'] })

// A decodable tone exercises the browser media pipeline instead of mocking play().
const samples = 16000, audio = Buffer.alloc(44 + samples * 2)
audio.write('RIFF', 0); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22)
audio.writeUInt32LE(16000, 24); audio.writeUInt32LE(32000, 28)
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34)
audio.write('data', 36); audio.writeUInt32LE(samples * 2, 40)
for (let i = 0; i < samples; i++) audio.writeInt16LE(Math.round(1000 * Math.sin(i * 2 * Math.PI * 440 / 16000)), 44 + i * 2)

async function fixture({ blocked = false, failure = false, invalidAudio = false } = {}) {
  const context = await browser.newContext()
  await context.addInitScript(({ blocked }) => {
    sessionStorage.setItem('mianxu.session', 'fixture-token')
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [] }),
    } })
    if (blocked) HTMLMediaElement.prototype.play = function () {
      return Promise.reject(new DOMException('autoplay blocked', 'NotAllowedError'))
    }
    const revoke = URL.revokeObjectURL.bind(URL)
    window.revokedAudioUrls = []
    URL.revokeObjectURL = url => { window.revokedAudioUrls.push(url); revoke(url) }
  }, { blocked })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const requests = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  const session = { id: 'session-1', state: 'READY', roleId: 1, resumeId: 'resume-1', interviewerStyle: 'direct',
    remainingMillis: 600000, serverTime: Date.now(), turn: { id: 'turn-1', text: '请介绍你的项目。', deadlineAt: 0, uploadBy: 0 } }
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    const ok = data => route.fulfill({ json: { code: 'OK', message: '成功', data } })
    if (path === '/api/users/me') return ok({ id: 'student', nickname: '测试', role: 'STUDENT', status: 'ACTIVE' })
    if (path === '/api/formal-interviews/options') return ok({ roles: [{ id: 1, name: 'Java 后端', skills: [] }],
      resumes: [{ id: 'resume-1', label: '简历 V1' }], projects: [{ id: 'project-1', name: '项目', resumeId: 'resume-1' }], asrReady: true, modelReady: true })
    if (path === '/api/voice/status') return ok({ asrConfigured: true, ttsConfigured: true })
    if (path === '/api/formal-interviews' && request.method() === 'POST') { requests.push(request.postDataJSON()); return ok(session) }
    if (path === '/api/formal-interviews/session-1') return ok(session)
    if (path === '/api/voice/speech') {
      requests.push(request.postDataJSON())
      if (failure) return route.fulfill({ status: 502, json: { code: 'SPEECH_UNAVAILABLE', message: '语音服务暂不可用' } })
      return route.fulfill({ status: 200, contentType: invalidAudio ? 'audio/mpeg' : 'audio/wav', body: invalidAudio ? Buffer.from('invalid-audio') : audio })
    }
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: '未提供', data: null } })
  })
  await page.goto(base + '/#/formal')
  assert.equal(await page.getByLabel('面试官风格').count(), 0)
  await page.getByRole('button', { name: '检查麦克风并开始' }).click()
  return { context, page, requests, errors, session }
}

try {
  const { context, page, requests, errors, session } = await fixture()
  const player = page.getByLabel('面试官提问录音')
  await expect(player).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0)
  assert.deepEqual(requests[0], { roleId: 1, resumeId: 'resume-1' })
  assert.deepEqual(requests[1], { text: '请介绍你的项目。', voice: 'xiaogang', speechRate: 80 })
  await expect(page.getByText('请听面试官提问')).toBeVisible()
  assert.equal(await page.locator('main').getByText('项目深挖').count(), 0)
  assert.equal(await page.getByText('技术问答').count(), 0)
  await page.getByRole('button', { name: '显示文字' }).click()
  await expect(page.getByRole('heading', { name: '请介绍你的项目。', exact: true })).toBeVisible()
  await expect.poll(() => player.evaluate(audio => audio.ended)).toBe(true)
  const firstUrl = await player.getAttribute('src')
  await page.getByRole('button', { name: '重新播报' }).click()
  await expect.poll(() => player.evaluate(audio => !audio.paused && audio.currentTime > 0)).toBe(true)
  assert.equal(await player.getAttribute('src'), firstUrl)
  assert.equal(requests.filter(item => item.voice).length, 1, 'Replay must reuse audio for the same turn')

  session.turn = { ...session.turn, id: 'turn-2', text: '请说明你的个人职责。' }
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '刷新状态' }).click()
  await expect.poll(() => player.getAttribute('src')).not.toBe(firstUrl)
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0)
  assert.equal(requests.filter(item => item.voice).length, 2, 'A new turn must synthesize its own question')
  assert.equal(requests.at(-1).text, session.turn.text)
  assert.ok(await page.evaluate(url => window.revokedAudioUrls.includes(url), firstUrl))
  assert.deepEqual(errors, [])
  await context.close()
  console.log('PASS real audio decoding/playback, cached replay, new-turn playback and old URL cleanup')

  const blocked = await fixture({ blocked: true })
  await expect(blocked.page.getByText('浏览器阻止了自动播放，请点击播放器播放。')).toBeVisible()
  await expect(blocked.page.getByLabel('面试官提问录音')).toHaveAttribute('src', /^blob:/)
  await expect(blocked.page.getByRole('button', { name: '重新播报' })).not.toHaveClass(/is-loading/)
  assert.deepEqual(blocked.errors, [])
  await blocked.context.close()
  console.log('PASS autoplay restriction shows manual playback with a valid audio source')

  for (const options of [{ failure: true }, { invalidAudio: true }]) {
    const failed = await fixture(options)
    await expect(failed.page.getByText(options.failure ? '语音暂时无法播放，可重试或查看文字问题。' : '音频无法播放，请重试播报或查看文字问题。')).toBeVisible()
    await expect(failed.page.getByRole('heading', { name: '请介绍你的项目。', exact: true })).toBeVisible()
    await expect(failed.page.getByRole('button', { name: '重新播报' })).not.toHaveClass(/is-loading/)
    assert.deepEqual(failed.errors, [])
    await failed.context.close()
  }
  console.log('PASS synthesis and decoding failures stop loading and reveal the question')
} finally { await browser.close() }
