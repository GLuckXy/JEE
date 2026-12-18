import { chromium } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'

const backend = 'http://127.0.0.1:8097'
const output = 'test-results/audit-20261213'
await mkdir(output, { recursive: true })
const results = { environment: 'isolated H2; configured external speech/model services; synthetic inputs', checks: [] }
let token, browser
async function request(method, path, body) {
  const start = performance.now()
  const response = await fetch(backend + '/api' + path, {
    method, signal: AbortSignal.timeout(90000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  const bytes = Buffer.from(await response.arrayBuffer())
  const ms = Math.round(performance.now() - start)
  const type = response.headers.get('content-type') || ''
  const data = type.includes('json') ? JSON.parse(bytes.toString()) : null
  return { status: response.status, ms, type, bytes, data: data?.data, error: data?.message, code: data?.code }
}
function record(name, value) { results.checks.push({ name, ...value }); console.log(name, JSON.stringify(value)) }
try {
  const account = 'sp' + randomUUID().replaceAll('-', '').slice(0, 10), password = 'Audit9-' + randomUUID()
  await request('POST', '/auth/register', { account, password, nickname: '语音隔离测试' })
  token = (await request('POST', '/auth/login', { account, password })).data.accessToken
  record('speech_configuration', (await request('GET', '/voice/status')).data)
  const options = await request('GET', '/formal-interviews/options')
  record('formal_configuration', { status: options.status, data: options.data })
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:5183')
  for (const [index, text] of ['你好，请介绍你负责的项目。', '请介绍项目中事务边界的设计，以及遇到异常时如何保证数据一致性。', '你好，请介绍你负责的项目。'].entries()) {
    const result = await request('POST', '/voice/speech', { text, voice: 'xiaoyun', speechRate: 0 })
    const summary = { status: result.status, ms: result.ms, textLength: text.length, byteCount: result.bytes.length, type: result.type, error: result.error }
    if (result.status !== 200) { record('tts_' + index, summary); continue }
    await writeFile(`${output}/speech-${index}.mp3`, result.bytes)
    const converted = await page.evaluate(async base64 => {
      const { toPcmWav } = await import('/src/modules/voice/wav.js')
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
      const context = new AudioContext()
      const decoded = await context.decodeAudioData(bytes.buffer.slice(0))
      const info = { durationSeconds: decoded.duration, channels: decoded.numberOfChannels }
      await context.close()
      const wav = await toPcmWav(new Blob([bytes], { type: 'audio/mpeg' }))
      return { ...info, wav: Array.from(new Uint8Array(await wav.arrayBuffer())) }
    }, result.bytes.toString('base64'))
    record('tts_' + index, { ...summary, decodable: true, durationSeconds: Number(converted.durationSeconds.toFixed(2)) })
    if (index === 0) {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(converted.wav)], { type: 'audio/wav' }), 'synthetic.wav')
      const upload = await request('POST', '/voice/audio', form)
      if (upload.status !== 200) { record('asr_upload', { status: upload.status, error: upload.error }); continue }
      const asr = await request('POST', `/voice/audio/${upload.data.id}/transcribe`)
      record('asr_synthetic', { status: asr.status, ms: asr.ms, audioSeconds: Number(converted.durationSeconds.toFixed(2)), text: asr.data?.text, error: asr.error })
    }
  }
  const roles = (await request('GET', '/training/roles')).data
  const role = roles.find(r => r.name.includes('Java'))
  const question = (await request('GET', '/training/questions?roleId=' + role.id)).data[0]
  const session = (await request('POST', '/training/sessions', { mode: 'NORMAL', roleId: role.id, questionIds: [question.id] })).data
  const answer = (await request('POST', `/training/sessions/${session.id}/answers`, { position: 0, roundNumber: 1, text: '相等对象必须具有相同哈希值，哈希集合先定位桶再比较，所以重写 equals 时应同时重写 hashCode。', requestKey: randomUUID() })).data
  const evaluation = await request('POST', `/training/answers/${answer.id}/evaluation`)
  record('configured_evaluation', { status: evaluation.status, ms: evaluation.ms, data: evaluation.data, error: evaluation.error })
  await request('POST', `/training/sessions/${session.id}/end`, { position: 0, roundNumber: 1 })
  const start = performance.now()
  let detail
  do {
    detail = await request('GET', `/reports/sessions/${session.id}`)
    if (detail.data?.status !== 'PENDING') break
    await new Promise(resolve => setTimeout(resolve, 300))
  } while (performance.now() - start < 65000)
  record('configured_report', { status: detail.status, reportStatus: detail.data?.status, waitMs: Math.round(performance.now() - start), score: detail.data?.summary?.totalScore, answers: detail.data?.answers })
  const stream = 'BT /F1 12 Tf 50 700 Td (Skills) Tj 0 -20 Td (Java, SQL) Tj 0 -20 Td (Projects) Tj 0 -20 Td (Synthetic Audit Platform) Tj ET'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(v => String(v).padStart(10, '0') + ' 00000 n ').join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  const form = new FormData()
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'synthetic-audit.pdf')
  const uploaded = await request('POST', '/resumes', form)
  const resume = uploaded.data.summary
  const payload = { education: [], skills: ['Java', 'MySQL'], internships: [], projects: [{ name: '隔离审查课程平台', goal: '课程练习', responsibility: '本人实现登录接口、事务提交与异常回滚测试', techStack: ['Java', 'MySQL'], difficulty: '并发提交', solution: '幂等校验', result: '完成课程演示', improvement: '增加监控' }] }
  const draft = await request('PUT', `/resumes/${resume.id}/parsed-data`, { expectedRevision: resume.revision, payload })
  const confirmed = await request('POST', `/resumes/${resume.id}/confirm`, { expectedRevision: draft.data.summary.revision })
  record('formal_resume_fixture', { uploaded: uploaded.status, draft: draft.status, confirmed: confirmed.status })
  const formal = await request('POST', '/formal-interviews', { roleId: role.id, resumeId: resume.id })
  record('formal_create_live_model', { status: formal.status, ms: formal.ms, state: formal.data?.state, prompt: formal.data?.turn?.text, error: formal.error })
  if (formal.status === 201) {
    const speech = await request('POST', '/voice/speech', { text: formal.data.turn.text, voice: 'xiaoyun', speechRate: 0 })
    record('formal_first_prompt_tts', { status: speech.status, ms: speech.ms, byteCount: speech.bytes.length, error: speech.error })
    const end = await request('POST', `/formal-interviews/${formal.data.id}/end`, { reason: 'EARLY_EXIT' })
    record('formal_end', { status: end.status, error: end.error })
  }
  results.completed = true
} catch (error) { results.completed = false; results.error = error.message; console.error(error.message); process.exitCode = 1 }
finally { await browser?.close(); await writeFile(output + '/speech-results.json', JSON.stringify(results, null, 2)) }
