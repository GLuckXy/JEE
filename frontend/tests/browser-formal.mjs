import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const base = process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext()
await context.addInitScript(() => {
  sessionStorage.setItem('mianxu.session', 'fixture-token')
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [] }) } })
  HTMLMediaElement.prototype.play = function () { return Promise.reject(new Error('autoplay blocked')) }
  HTMLMediaElement.prototype.pause = function () {}
})
const page = await context.newPage()
const requests = []
const session = { id: 'session-1', state: 'READY', roleId: 1, resumeId: 'resume-1', interviewerStyle: 'direct', remainingMillis: 600000, serverTime: Date.now(), turn: { id: 'turn-1', text: '请介绍你的项目。', deadlineAt: 0, uploadBy: 0 } }
await page.route('**/api/**', async route => {
  const request = route.request(), path = new URL(request.url()).pathname
  const ok = data => route.fulfill({ json: { code: 'OK', message: '成功', data } })
  if (path === '/api/users/me') return ok({ id: 'student', nickname: '测试', role: 'STUDENT', status: 'ACTIVE' })
  if (path === '/api/formal-interviews/options') return ok({ roles: [{ id: 1, name: 'Java 后端', skills: [] }], resumes: [{ id: 'resume-1', label: '简历 V1' }], projects: [{ id: 'project-1', name: '项目', resumeId: 'resume-1' }], asrReady: true, modelReady: true })
  if (path === '/api/voice/status') return ok({ asrConfigured: true, ttsConfigured: true })
  if (path === '/api/formal-interviews' && request.method() === 'POST') { requests.push(request.postDataJSON()); return ok(session) }
  if (path === '/api/voice/speech') { requests.push(request.postDataJSON()); return route.fulfill({ status: 200, contentType: 'audio/mpeg', body: 'fake-audio' }) }
  return route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: '未提供', data: null } })
})
try {
  await page.goto(base + '/#/formal')
  assert.equal(await page.getByLabel('面试官风格').count(), 0)
  await page.getByRole('button', { name: '检查麦克风并开始' }).click()
  await page.getByText('请听面试官提问').waitFor()
  await page.getByText('浏览器阻止了自动播放，请点击播放器播放。').waitFor()
  const audioSrc = await page.getByLabel('面试官提问录音').getAttribute('src')
  assert.ok(audioSrc && audioSrc.startsWith('blob:'), `expected blob audio src, got ${audioSrc}`)
  assert.deepEqual(requests[0], { roleId: 1, resumeId: 'resume-1' })
  assert.deepEqual(requests[1], { text: '请介绍你的项目。', voice: 'xiaogang', speechRate: 80 })
  assert.equal(await page.getByText('项目深挖').count(), 0)
  assert.equal(await page.getByText('技术问答').count(), 0)
  await page.getByRole('button', { name: '显示文字' }).click()
  await page.getByText('请介绍你的项目。').waitFor()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/voice/speech')),
    page.getByRole('button', { name: '重新播报' }).click()])
  assert.equal(requests.filter(item => item.voice).length, 2)
  console.log('PASS formal resume selection, hidden stages, voice profile, autoplay fallback, captions and replay')
} finally { await browser.close() }
