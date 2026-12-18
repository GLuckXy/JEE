import { chromium, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
const backend = 'http://127.0.0.1:8087', frontend = 'http://127.0.0.1:5183'
const output = 'test-results/audit-20261213'
await mkdir(output, { recursive: true })
const report = { environment: { backend, frontend, database: 'isolated in-memory H2', externalServices: 'disabled' }, checks: [], findings: [], metrics: [], screenshots: [] }
let token
const record = (name, value) => { report.checks.push({ name, ...value }); console.log(name, JSON.stringify(value)) }
async function call(method, path, body, expected = 200, auth = token) {
  const start = performance.now()
  const response = await fetch(backend + '/api' + path, { method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined })
  const json = await response.json()
  if (expected !== null && response.status !== expected) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(json)}`)
  return { status: response.status, code: json.code, data: json.data, ms: performance.now() - start }
}
async function actor() {
  const account = 'au' + randomUUID().replaceAll('-', '').slice(0, 10), password = 'Audit9-' + randomUUID()
  await call('POST', '/auth/register', { account, password, nickname: '隔离审查学生' }, 200, null)
  return (await call('POST', '/auth/login', { account, password }, 200, null)).data.accessToken
}
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  token = await actor()
  const roles = (await call('GET', '/training/roles')).data
  const role = roles.find(r => r.name.includes('Java'))
  const questions = (await call('GET', '/training/questions?roleId=' + role.id)).data
  const question = questions.find(q => q.title.includes('equals'))
  const fullQuestion = (await call('GET', '/content/questions/' + question.id)).data
  report.fixture = { roles: roles.length, questionId: question.id, questionFields: Object.keys(fullQuestion) }
  async function train(answer, mode = 'NORMAL', q = question) {
    const session = (await call('POST', '/training/sessions', { mode, roleId: role.id, questionIds: [q.id], ...(mode === 'SPECIAL' ? { topic: q.topic } : {}) })).data
    const submitted = (await call('POST', `/training/sessions/${session.id}/answers`, { position: 0, roundNumber: 1, text: answer, requestKey: randomUUID() })).data
    await call('POST', `/training/answers/${submitted.id}/evaluation`)
    await call('POST', `/training/sessions/${session.id}/end`, { position: 0, roundNumber: 1 })
    let detail
    for (let attempt = 0; attempt < 30; attempt++) {
      detail = (await call('GET', `/reports/sessions/${session.id}`)).data
      if (detail.status !== 'PENDING') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    if (detail.status !== 'COMPLETED') throw new Error('Report not completed: ' + session.id)
    return { session, detail }
  }
  const low = await train('我不知道。')
  record('normal_training_feedback_report', { passed: true, score: low.detail.summary.totalScore })
  const first = low.detail
  const savedReport = JSON.stringify(first)
  const repeated = (await call('POST', `/reports/sessions/${first.sessionId}/generate`)).data
  record('completed_report_regenerate_preserves_snapshot', { passed: savedReport === JSON.stringify(repeated) })
  const retrain = await call('POST', `/reports/sessions/${first.sessionId}/retrain`, { answerId: first.answers[0].id })
  record('report_retrain_creates_special_session', { passed: (await call('GET', '/training/sessions/' + retrain.data.targetSessionId)).data.mode === 'SPECIAL' })
  const other = await actor()
  for (const path of [`/training/sessions/${first.sessionId}`, `/reports/sessions/${first.sessionId}`, `/reports/evaluations/${first.answers[0].id}`]) {
    const result = await call('GET', path, undefined, null, other)
    record('cross_account_' + path.split('/')[1], { status: result.status, passed: result.status === 404 })
  }
  for (const [method, path, body] of [
    ['POST', '/training/sessions', {}], ['POST', '/training/sessions', null],
    ['POST', '/voice/speech', null], ['POST', '/voice/speech', {}],
    ['POST', '/formal-interviews', {}], ['GET', '/reports/history?page=0'],
    ['GET', '/content/jobs?size=1001'], ['GET', '/training/questions?roleId=999999'],
  ]) {
    const result = await call(method, path, body, null)
    record('invalid_' + method + '_' + path + '_' + JSON.stringify(body), { status: result.status, code: result.code, passed: result.status >= 400 && result.status < 500 })
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.addInitScript(value => sessionStorage.setItem('mianxu.session', value), token)
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  async function capture(name, route) {
    const requests = [], failed = []
    const listener = request => { if (request.url().includes('/api/')) requests.push(new URL(request.url()).pathname) }
    const failListener = response => { if (response.url().includes('/api/') && response.status() >= 400) failed.push({ path: new URL(response.url()).pathname, status: response.status() }) }
    page.on('request', listener); page.on('response', failListener)
    const start = performance.now()
    await page.goto(frontend + '/?audit=' + randomUUID() + '#' + route)
    await page.locator('main h1').waitFor()
    await expect(page.locator('.el-loading-mask:visible')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    page.off('request', listener); page.off('response', failListener)
    const path = `${output}/${name}.png`
    await page.screenshot({ path, fullPage: true })
    report.screenshots.push(path)
    return { requests, failed, ms: Math.round(performance.now() - start), text: await page.locator('main').innerText() }
  }
  const oneGrowth = await capture('growth-one-report', '/growth')
  const radar = await page.locator('.radar-label').allTextContents()
  const heat = await page.locator('.heat-cell title').allTextContents()
  report.findings.push({ id: 'GROWTH-FIRST-BASELINE', radar, apiScores: first.summary.dimensionScores })
  report.findings.push({ id: 'GROWTH-DOUBLE-COUNT', heat: heat.filter(text => !text.endsWith('0 次训练记录')), endedReportCount: 1, sessions: (await call('GET', '/training/sessions')).data.map(s => ({ state: s.state, effectiveMs: s.effectiveMs, endedAt: s.endedAt })) })
  const link = await page.getByRole('link', { name: /发起专项突破/ }).getAttribute('href')
  report.findings.push({ id: 'GROWTH-RETRAIN-NOT-TARGETED', href: link, lowestDimension: Object.entries(first.summary.dimensionScores).sort((a,b) => a[1]-b[1])[0] })
  const firstArchive = await capture('archive-one-report', '/archive')
  report.findings.push({ id: 'ARCHIVE-BEFORE-RETRAIN', requestCount: firstArchive.requests.length, checkinBefore: firstArchive.text.match(/今日[^\n]*|已完成[^\n]*/g) })
  await page.route('**/api/reports/sessions/*/retrain', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'AUDIT_UNAVAILABLE', message: '隔离测试：模拟复练创建失败' }) }))
  const failedCreate = page.waitForResponse(r => r.url().endsWith('/retrain') && r.status() === 503)
  await page.getByText('立即复练打卡', { exact: false }).first().click()
  await failedCreate
  await expect(page).toHaveURL(/#\/archive$/)
  const failedRetrainArchive = await capture('archive-failed-retrain-checkin', '/archive')
  report.findings.push({ id: 'ARCHIVE-PREMATURE-CHECKIN', failedCreationStatus: 503, text: failedRetrainArchive.text.match(/已打卡[^\n]*/), storage: await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('mianxu.archive.')).map(([, value]) => JSON.parse(value))) })
  await page.unroute('**/api/reports/sessions/*/retrain')
  const highAnswer = '首先，重写 equals 时也应重写 hashCode，因为相等对象必须具有相同哈希值；哈希值相同不保证相等；哈希集合先定位桶再比较；仅重写equals可能违反集合预期。其次，HashMap 和 HashSet 先根据哈希值定位桶，再用 equals 比较键，所以需要遵守一致性约定。然后用两个内容相等但实例不同的对象测试，验证 put 和 get 能正确查找。最后应关注不可变键、空值、线程安全和碰撞处理，避免修改键之后查找失败。'
  const high = await train(highAnswer)
  const laterArchive = await capture('archive-improved-answer', '/archive')
  report.findings.push({ id: 'ARCHIVE-IMPROVEMENT', firstScore: first.summary.totalScore, latestScore: high.detail.summary.totalScore, text: laterArchive.text })
  const singleton = questions.find(q => !questions.some(other => other.id !== q.id && other.topic === q.topic))
  if (singleton) {
    const single = await train('我不知道。', 'NORMAL', singleton)
    const result = await call('POST', `/reports/sessions/${single.detail.sessionId}/retrain`, { answerId: single.detail.answers[0].id }, null)
    record('singleton_category_retrain', { status: result.status, code: result.code, title: singleton.title })
  }
  for (let i = 0; i < 52; i++) await train(i % 2 ? highAnswer : '我不知道。', i % 3 === 0 ? 'SPECIAL' : 'NORMAL')
  const history = (await call('GET', '/reports/history?size=100')).data
  const allDetails = await Promise.all(history.records.map(async row => (await call('GET', `/reports/sessions/${row.sessionId}`)).data))
  const actualAvg = allDetails.reduce((sum, row) => sum + row.summary.totalScore, 0) / allDetails.length
  const actualEffectiveMs = allDetails.reduce((sum, row) => sum + row.effectiveMs, 0)
  const growth = await capture('growth-many-reports', '/growth')
  await page.getByRole('button', { name: '全部', exact: true }).click()
  const kpis = await page.locator('.growth-kpi-card').allTextContents()
  report.findings.push({ id: 'GROWTH-TRUNCATED-HISTORY', actualCompleted: history.total, actualAvg: Math.round(actualAvg*10)/10, actualEffectiveMs, kpis, requestCount: growth.requests.length, detailRequests: growth.requests.filter(p => p.startsWith('/api/reports/sessions/')).length })
  const archive = await capture('archive-many-reports', '/archive')
  report.findings.push({ id: 'ARCHIVE-TRUNCATED-HISTORY', actualCompleted: history.total, requestCount: archive.requests.length, detailsRead: archive.requests.filter(p => p.startsWith('/api/reports/sessions/')).length })
  const training = await capture('training-many-reports', '/training')
  report.findings.push({ id: 'TRAINING-REQUEST-FANOUT', requestCount: training.requests.length, progressRequests: training.requests.filter(p => /^\/api\/training\/sessions\//.test(p)).length })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const route of ['/resumes', '/projects', '/demos', '/training', '/practice', '/formal', '/reports', '/growth', '/archive']) {
      const result = await capture(`${width}-${route.slice(1)}`, route)
      record('page_' + width + route, { overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), failedRequests: result.failed, apiRequests: result.requests.length, elapsedMs: result.ms })
    }
  }
  record('browser_runtime_errors', { passed: !errors.length, errors })
  for (const [path, concurrency, count] of [
    ['/users/me', 1, 30], ['/training/questions?roleId=' + role.id, 1, 30],
    ['/reports/history?size=50', 1, 30], ['/reports/sessions/' + first.sessionId, 1, 30],
    ['/reports/history?size=50', 10, 100], ['/training/questions?roleId=' + role.id, 10, 100],
  ]) {
    const durations = [], statuses = []
    const start = performance.now()
    let index = 0
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (index++ < count) { const result = await call('GET', path, undefined, null); durations.push(result.ms); statuses.push(result.status) }
    }))
    const elapsedMs = performance.now() - start
    durations.sort((a,b) => a-b)
    const metric = { path, concurrency, requests: count, failures: statuses.filter(s => s !== 200).length, p50Ms: Math.round(durations[Math.ceil(count*0.5)-1]), p95Ms: Math.round(durations[Math.ceil(count*0.95)-1]), maxMs: Math.round(durations.at(-1)), throughputPerSecond: Math.round(count*1000/elapsedMs) }
    report.metrics.push(metric); console.log('METRIC', JSON.stringify(metric))
  }
  await context.close()
  report.completed = true
} catch (error) { report.completed = false; report.error = error.stack; console.error(error); process.exitCode = 1 }
finally { await writeFile(output + '/results.json', JSON.stringify(report, null, 2)); await browser.close(); console.log('REPORT ' + output + '/results.json') }
