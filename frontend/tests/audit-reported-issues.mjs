import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'

const base = new URL(process.env.FRONTEND_URL || 'http://127.0.0.1:5184')
if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw new Error('Use a local frontend')
const output = 'test-results/audit-20261213/pdf-crosscheck'
await mkdir(output, { recursive: true })
const result = { mockedApi: true, checks: [], errors: [] }
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  for (const scenario of ['open-save-reload', 'closed-after-reload', 'fresh-document']) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const context = await browser.newContext()
      await context.addInitScript(() => {
        sessionStorage.setItem('mianxu.session', 'isolated-pdf-crosscheck')
        Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } })
        window.auditRoutes = [location.hash]
        addEventListener('hashchange', () => window.auditRoutes.push(location.hash))
      })
      const page = await context.newPage(), unexpected = [], created = []
      page.on('pageerror', error => result.errors.push(error.message))
      let user = { id: 'pdf-student', account: 'pdfstudent', nickname: '报告核对学生', role: 'STUDENT', status: 'ACTIVE', email: null, phone: null, school: null, major: null }
      await page.route('**/api/**', async route => {
        const req = route.request(), path = new URL(req.url()).pathname
        const ok = data => route.fulfill({ json: { code: 'OK', message: '成功', data } })
        if (path === '/api/users/me') { if (req.method() === 'PUT') user = { ...user, ...req.postDataJSON() }; return ok(user) }
        if (path === '/api/formal-interviews/options') return ok({ roles: [{ id: 1, name: 'Java 后端', skills: [] }], resumes: [{ id: 'r1', label: '第一份简历 · V1' }, { id: 'r2', label: '第二份简历 · V2' }], projects: [{ id: 'p1', name: '第一份项目', resumeId: 'r1' }, { id: 'p2', name: '第二份项目', resumeId: 'r2' }], asrReady: true, modelReady: true })
        if (path === '/api/voice/status') return ok({ asrConfigured: true, ttsConfigured: false })
        if (path === '/api/formal-interviews' && req.method() === 'POST') {
          created.push(req.postDataJSON())
          return ok({ id: 'pdf-session', state: 'READY', roleId: 1, resumeId: 'r2', interviewerStyle: 'balanced', remainingMillis: 600000, serverTime: Date.now(), turn: { id: 'pdf-turn', text: '请介绍你自己的经历。', deadlineAt: 0, uploadBy: 0 } })
        }
        if (path === '/api/resumes') return ok({ total: 0, page: 1, size: 8, records: [] })
        unexpected.push(path)
        return route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: '未提供的隔离接口' } })
      })
      await page.goto(new URL('/#/formal?projectId=p2', base).href)
      await expect(page.locator('.formal-choices').getByText('第二份简历 · V2', { exact: true })).toBeVisible()
      if (scenario === 'open-save-reload' && attempt === 1) {
        await page.screenshot({ path: output + '/formal-resume-scope.png', fullPage: true })
        const selectedProjectNameVisible = await page.locator('main').getByText('第二份项目', { exact: true }).count() > 0
        await page.getByRole('button', { name: '检查麦克风并开始', exact: true }).click()
        await expect(page.getByRole('heading', { name: '请介绍你自己的经历。', exact: true })).toBeVisible()
        result.checks.push({ issue: 'PDF-03', selectedResumeVisible: true, selectedProjectNameVisible, createRequest: created[0] })
        // Clear the synthetic active session before testing navigation from the setup screen.
        await page.evaluate(() => { for (const key of Object.keys(sessionStorage)) if (key !== 'mianxu.session') sessionStorage.removeItem(key) })
        await page.reload()
        await expect(page.locator('.formal-choices')).toBeVisible()
      }
      if (scenario !== 'fresh-document') {
        await page.locator('.user-menu').click()
        await page.getByRole('menuitem', { name: '个人资料', exact: true }).click()
        await page.getByLabel('学校（选填）', { exact: true }).fill('隔离学校')
        await page.getByRole('button', { name: '保存资料', exact: true }).click()
        await expect(page.getByText('个人资料已保存', { exact: true })).toBeVisible()
        await page.reload()
        await expect(page.getByLabel('学校（选填）', { exact: true })).toHaveValue('隔离学校')
        if (scenario === 'closed-after-reload') {
          await page.getByRole('button', { name: '收起个人资料', exact: true }).click()
          await expect(page.getByRole('dialog', { name: '个人资料', exact: true })).toBeHidden()
        }
      }
      const before = new URL(page.url()).hash
      const target = scenario === 'fresh-document' ? '/?pdfCrosscheck=fresh#/admin/users' : '/#/admin/users'
      await page.goto(new URL(target, base).href)
      await expect.poll(() => new URL(page.url()).hash).toBe('#/resumes')
      await page.waitForLoadState('networkidle')
      const finalHash = new URL(page.url()).hash
      const check = { issue: 'PDF-04', scenario, attempt, before, finalHash, passed: finalHash === '#/resumes', unauthorizedApiRequests: unexpected.filter(path => path.startsWith('/api/admin/')), routes: await page.evaluate(() => window.auditRoutes) }
      result.checks.push(check)
      console.log(JSON.stringify(check))
      await context.close()
    }
  }
  result.completed = true
} catch (error) { result.completed = false; result.failure = error.message; process.exitCode = 1; console.error(error.message) }
finally { await browser.close(); await writeFile(output + '/results.json', JSON.stringify(result, null, 2)) }
