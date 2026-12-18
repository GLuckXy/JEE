import { chromium } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'

const backend = 'http://127.0.0.1:8097'
const output = 'test-results/formal-live'
await mkdir(output, { recursive: true })
const results = { environment: 'isolated H2; configured external speech/model services; synthetic inputs', checks: [] }
if (process.env.AUDIT_LOCAL_TTS !== '1') throw new Error('Live synthetic speech opt-in required')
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
  const roles = (await request('GET','/training/roles')).data
  const role = roles.find(r => r.name.includes('Java'))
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

  browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required'] })
  const page = await browser.newPage()
  await page.route('**/api/**',async route => route.fulfill({response:await route.fetch({url:route.request().url().replace('127.0.0.1:5183','127.0.0.1:8097')})}))
  await page.addInitScript(value => sessionStorage.setItem('mianxu.session',value),token)
  const prefetch = page.waitForResponse('**/api/voice/speech')
  await page.goto('http://127.0.0.1:5183/#/formal')
  await page.evaluate(() => document.addEventListener('playing', () => window.started = performance.now(),true))
  const first = await prefetch
  if (first.status() !== 200) throw Error('speech failed')
  const create = page.waitForResponse(r => r.url().endsWith('/formal-interviews') && r.request().method()==='POST')
  await page.getByRole('button',{name:'检查麦克风并开始'}).click()
  let current = (await (await create).json()).data
  await page.waitForFunction(() => window.started)
  record('prefetch_play_ms',await page.evaluate(() => Math.round(window.started - performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/formal-interviews')).at(-1).responseEnd)))
  const id = current.id
  const opening = '我希望做Java后端，因为我喜欢解决数据一致性问题。在课程平台上，我负责设计登录和提交接口，使用数据库事务保证异常时能回滚，做过并发测试。'
  const project = '我独立负责课程平台的提交接口。前端由同学负责。我为请求编号建立唯一索引，在同一个事务里保存请求编号和作答，重复请求返回已有结果。用两个线程并发提交，确认只插入一行。这个经历让我熟悉后端接口的异常处理。'
  const technical = '我会先复现问题，记录异常日志，并在相同输入下比较修改前后的结果。如果出现并发访问，我会先考虑数据库唯一索引和事务，验证两次请求只有一次写入。'
  const memo = new Map()
  async function wav(text, seconds) {
    const key=text+seconds
    if (memo.has(key)) return memo.get(key)
    const voice = await request('POST','/voice/speech',{text,voice:'xiaoyun',speechRate:0})
    if(voice.status!==200) throw Error('failed synthetic voice')
    const bytes = await page.evaluate(async ({base64,seconds})=>{
      const {toPcmWav}=await import('/src/modules/voice/wav.js')
      const wav=await toPcmWav(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:'audio/mpeg'}))
      const data=new Uint8Array(await wav.arrayBuffer())
      if (!seconds) return Array.from(data)
      const out=new Uint8Array(44+seconds*32000)
      out.set(data.subarray(0,44))
      for(let n=44;n<out.length;n+=data.length-44) out.set(data.subarray(44,44+out.length-n),n)
      const view=new DataView(out.buffer)
      view.setUint32(4,out.length-8,true)
      view.setUint32(40,out.length-44,true)
      return Array.from(out)
    },{base64:voice.bytes.toString('base64'),seconds})
    const blob=new Blob([new Uint8Array(bytes)],{type:'audio/wav'})
    memo.set(key,blob)
    return blob
  }
  let tech=false
  for(let n=0;n<14 && current.turn;n++) {
    const turn=current.turn
    const path='/formal-interviews/'+id+'/turns/'+turn.id
    const text=turn.text
    if(text.includes('关键条件') || text.includes('第一个线程跑完')) tech=true
    const answer = await wav(!n?opening:tech?technical:project,!n?60:0)
    const form=new FormData()
    form.append('audio',answer,'fixture.wav')
    await request('POST',path+'/start')
    await request('POST',path+'/stop')
    const next=await request('POST',path+'/audio',form)
    record('turn',{n,status:next.status,seconds:(answer.size-44)/32000,ms:next.ms})
    if (next.status!==200) throw Error(next.error)
    current=next.data
  }
  const reportPath='/reports/sessions/'+id
  for(let i=0;i<125;i++){
    const report=(await request('GET',reportPath)).data
    if(report.status!=='PENDING'){
      record('report',{status:report.status,score:report.summary?.totalScore,reason:report.summary?.summary,marks:report.editions?.[0]?.marks?.length})
      await writeFile(output+'/report.json',JSON.stringify(report,null,2))
      break
    }
    await new Promise(resolve=>setTimeout(resolve,1200))
  }
  if(!results.checks.some(c => c.name==='report' && c.status==='COMPLETED' && c.marks===37))
    throw Error('完整报告未生成，请检查测评记录')
  results.completed = true
} catch (error) { results.completed=false; console.error(error.message); process.exitCode=1 }
finally { await browser?.close(); await writeFile(output+'/results.json',JSON.stringify(results,null,2)) }
