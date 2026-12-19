import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const base = process.env.FRONTEND_URL || 'http://127.0.0.1:5173'
const portrait = process.env.PORTRAIT_FIXTURE ? (await readFile(process.env.PORTRAIT_FIXTURE)).toString('base64') : ''
const experiment = !!portrait && process.env.FLOW_TEST === '1'
const browser = await chromium.launch({ channel: 'msedge', headless: true,
  args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
const errors = []
if (process.env.DEBUG_PORTRAIT) {
  page.on('response', response => { if (/wasm|worker|\.task|vision/.test(response.url())) console.log(response.status(),response.url()) })
  page.on('console', msg => console.log(msg.type(), msg.text().slice(0,220)))
  page.on('requestfailed', req => console.log(req.url(),req.failure()))
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args)
        let count = 0
        this.addEventListener('message', e => { if (count++ % 20 === 0 || e.data.type !== 'sample') console.log(e.data.type, count, !!e.data.frame) })
        this.addEventListener('error', e => console.log('worker error', e.message))
      }
    }
  })
}
page.on('pageerror', err => errors.push(err.message))
page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text().slice(0, 280)) })
page.setDefaultTimeout(20000)
await page.addInitScript(({ portrait }) => {
  sessionStorage.setItem('mianxu.session', 'fixture-token')
  const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  window.tracks = []
  navigator.mediaDevices.getUserMedia = async options => {
    if (!options.video) return get(options)
    if (options.audio) throw Error('video mixed with audio')
    if (window.deny) throw new DOMException('denied','NotAllowedError')
    let stream
    if (portrait) {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,' + portrait
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 480
      canvas.height = 600
      const ctx = canvas.getContext('2d')
      const draw = () => ctx.drawImage(image,0,0,480,600)
      draw()
      const interval = setInterval(draw, 50)
      stream = canvas.captureStream(20)
      window.stopDrawing = () => clearInterval(interval)
    } else stream = await get(options)
    window.tracks.push(stream.getVideoTracks()[0])
    return stream
  }
}, { portrait })
const room = { id:'session-portrait', state:'READY', roleId:1, resumeId:'resume-1', remainingMillis:600000,
  turn:{id:'turn-1',text:'请介绍你的项目。'} }
let uploaded, models = 0, blockModel = true
const leaks = []
await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url()), path = url.pathname
  if (url.origin !== new URL(base).origin) leaks.push(url.origin)
  if (path.endsWith('.task') && !url.search) {
    models++
    if (blockModel) return route.abort()
  }
  if (!path.startsWith('/api/')) return route.continue()
  const ok = data => route.fulfill({json:{code:'OK',message:'成功',data}})
  const state = status => ok({...room,state:status,serverTime:Date.now()})
  if (path === '/api/users/me') return ok({id:'student',nickname:'学生',role:'STUDENT',status:'ACTIVE'})
  if (path.endsWith('/options')) return ok({roles:[{id:1,name:'Java 后端',skills:[]}],resumes:[{id:'resume-1',label:'简历'}],projects:[],asrReady:true,modelReady:true})
  if (path.endsWith('/voice/status')) return ok({asrConfigured:true,ttsConfigured:false})
  if (path === '/api/formal-interviews') {
    assert.deepEqual(request.postDataJSON(),{roleId:1,resumeId:'resume-1'})
    return state('READY')
  }
  if (path.endsWith('/start')) {
    room.turn.deadlineAt = Date.now()+60000
    return state('RECORDING')
  }
  if (path.endsWith('/stop')) return state('AWAITING_AUDIO')
  if (path.endsWith('/audio')) {
    const data = request.postDataBuffer()
    const start = data.indexOf('RIFF')
    assert.ok(start > 0)
    uploaded = data.subarray(start, start + data.readUInt32LE(start+4) + 8)
    assert.equal(data.toString('latin1').match(/Content-Disposition:/gi).length,1)
    return ok({...room,state:'ENDED',endReason:'COMPLETED',serverTime:Date.now(),turn:null})
  }
  if (path.endsWith('/audio/turn-2')) return route.fulfill({body:uploaded,contentType:'audio/wav'})
  if (path.endsWith('/audio/turn-1')) return route.fulfill({body:uploaded,contentType:'audio/wav'})
  if (path.endsWith('/reports/sessions/session-portrait')) return ok({
    sessionId:room.id, mode:'FORMAL', status:'COMPLETED', endedAt:Date.now(), endReason:'COMPLETED',
    effectiveMs:3000,questionCount:1,rule:{weights:{completeness:25,accuracy:30,structure:15,relevance:15,expression:15}},
    summary:{totalScore:82,dimensionScores:{expression:70},summary:'本场完成',answeredCount:1},
    editions:experiment ? [{revision:1,recordedAt:Date.now(),scores:{total:82,dimensions:{expression:75}},marks:[
      {group:1,criterion:{id:'expression1',dimension:'expression',label:'主线'},finding:{verdict:'met',turnId:'turn-2',quote:'再次核对',reason:'有依据'}},
      {group:1,criterion:{id:'expression2',dimension:'expression',label:'衔接'},finding:{verdict:'partial',turnId:'turn-2',quote:'核对',reason:'补充过程'}}]}] : [],
    answers:[{position:1,id:'evaluation',sourceId:'turn-1',stage:'INTRODUCTION',question:room.turn.text,audioId:'turn-1',text:'项目',referencePoints:[],effectiveMs:3000,
      rhythm:{available:true,recordingMs:3000,effectiveSpeechMs:900,questionToSpeechMs:100,score:90,fillerCount:0,longPauses:[{startMs:300,endMs:1900}]},
      evaluation:{expressionReview:{contribution:10.5,maximum:15,adjustment:0,evidence:[],parts:experiment ? [
        {name:'表达清晰度',score:3.5,maximum:5},{name:'表达连贯性',score:2.8,maximum:4},
        {name:'语音节奏',score:2.1,maximum:3},{name:'应答与恢复',score:2.1,maximum:3,fallback:true}] : undefined},totalScore:82,source:'RULE'}},...(experiment ? [{
        id:'followup',sourceId:'turn-2',position:1,followUp:true,question:'如何核实',audioId:'turn-2',text:'核对记录。\n再次核对。',referencePoints:[],effectiveMs:3000,
        rhythm:{available:true,recordingMs:3000,effectiveSpeechMs:1500,questionToSpeechMs:10,score:75,fillerCount:3,longPauses:[],timings:[{startMs:100,endMs:800},{startMs:1400,endMs:2100}]}
      }] : [])],retrainLinks:[]})
  leaks.push(path)
  return route.abort()
})
const button = name => page.getByRole('button',{name,exact:true})
try {
  await page.goto(base + '/#/formal')
  await button('开启摄像头').waitFor()
  assert.equal(await page.locator('video').count(),0)
  assert.equal(models,0)
  const choice = page.getByRole('checkbox',{name:'声画分析（实验性）'})
  assert.equal(await choice.isChecked(),false)
  await page.evaluate(() => { window.deny = true })
  await button('开启摄像头').click()
  await page.getByText(/无法开启摄像头/).waitFor()
  await page.evaluate(() => { window.deny = false })
  await button('开启摄像头').click()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await page.getByText(/本地分析暂不可用/).waitFor()
  assert.ok(await button('检查麦克风并开始').isEnabled())
  await button('关闭摄像头').click()
  assert.ok(await page.evaluate(() => {
    window.stopDrawing?.()
    return window.tracks.every(t => t.readyState === 'ended')
  }))
  blockModel = false
  if (experiment) {
    await choice.check()
    await page.locator('video').waitFor()
    await choice.uncheck()
    assert.equal(await page.locator('video').count(),0)
    await choice.check()
  }
  else await button('开启摄像头').click()
  if (portrait) {
    await page.getByText(/已完成校准|本地分析暂不可用/).waitFor({timeout:45000})
    assert.equal(await page.getByText(/本地分析暂不可用/).count(),0)
  }
  await button('检查麦克风并开始').click()
  await button('开始录音').waitFor()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  const video = page.locator('video')
  assert.ok(await video.evaluate(v => v.muted && v.autoplay && !v.controls && !v.srcObject.getAudioTracks().length))
  assert.equal(await page.locator('.portrait-layout canvas').count(),0)
  if (process.env.PORTRAIT_SCREENSHOTS) await page.screenshot({ path:'test-results/portrait-room.png',fullPage:true })
  await page.setViewportSize({width:390,height:840})
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({width:1280,height:840})
  await button('开始录音').click()
  await button('提交本题').waitFor()
  assert.equal(await choice.isChecked(),experiment)
  assert.ok(await choice.isDisabled())
  await page.waitForTimeout(experiment ? 5200 : 3400)
  assert.equal(await page.getByText(/本地分析暂不可用/).count(),0)
  if (!portrait) {
    await button('关闭摄像头').click()
    assert.equal(await video.count(),0)
    assert.ok(await page.evaluate(() => window.tracks.every(t => t.readyState === 'ended')))
  }
  await button('提交本题').click()
  await page.getByText('查看五维评估报告').waitFor()
  assert.ok(await page.evaluate(() => window.tracks.every(t => t.readyState === 'ended')))
  const summary = await page.evaluate(() => {
    window.stopDrawing?.()
    return JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith('mianxu.review.'))))
  })
  assert.ok(summary?.portrait.sampled > 0, JSON.stringify(summary))
  assert.equal(summary.portrait.state,portrait ? 'ok' : 'insufficient')
  if (experiment) {
    assert.ok(summary.flow.audio)
    assert.ok(summary.flow.points.length >= 2, JSON.stringify(summary.flow))
    assert.ok(summary.flow.points.some(point => point.length === 9))
    for (const [t, flag, ...values] of summary.flow.points) {
      assert.ok(t >= 0 && t < summary.flow.duration && [0,1].includes(flag))
      if (!values.length) continue
      assert.equal(values.length,7)
      assert.ok(Math.abs(values.reduce((a,b)=>a+b,0)-1000)<5)
    }
    console.log('Flow bins',summary.flow.points.length)
  } else assert.equal(summary.flow,undefined)
  console.log('MediaPipe samples',summary.portrait.sampled,'valid',summary.portrait.valid)
  await page.getByText('查看五维评估报告').click()
  await page.getByText(/本场表达权重 15%/).waitFor()
  await page.getByText(/表达得分 10.5/).waitFor()
  if (experiment) {
    await page.getByRole('img',{name:'情绪分布与语音时间轴'}).waitFor()
    await page.getByRole('slider',{name:'查看本题时间点'}).press('End')
    assert.equal(await page.locator('#review-evaluation .parts strong').count(),4)
    await page.getByLabel('全场表现趋势').getByText('2 追问').click()
    assert.equal(await page.evaluate(()=>document.activeElement.id),'review-followup')
    const card = page.locator('#review-followup')
    await card.getByRole('button',{name:'回听评分原句'}).click()
    await page.waitForFunction(()=>document.querySelector('#review-followup audio')?.currentTime >= 1.1)
    await page.waitForFunction(()=>document.querySelector('#review-followup audio')?.paused)
    assert.ok(await card.locator('audio').evaluate(a=>a.currentTime >= 2.4 && a.currentTime < 3))
    await card.getByRole('button',{name:'回听整题',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('#review-followup audio')?.currentTime < 1)
    assert.equal(await page.locator('#review-evaluation audio').count(),0)
    console.log('PASS follow-up evidence, bounded playback, ambiguous quote and trend navigation')
  }
  const rating = page.locator('#review-evaluation').getByRole('button',{name:'回答把握 4 级'})
  await rating.click()
  if (process.env.PORTRAIT_SCREENSHOTS) await page.screenshot({ path:'test-results/portrait-report.png',fullPage:true })
  await page.reload()
  await rating.waitFor()
  assert.equal(await rating.getAttribute('aria-pressed'),'true')
  await button('回听前后 5 秒').first().click()
  await page.waitForFunction(() => document.querySelector('audio')?.currentTime > 0)
  await button('清除本题本地记录').click()
  await page.locator('#review-evaluation').getByText(/没有本题的人像记录/).waitFor()
  assert.equal(await page.locator('.flow').count(),0)
  assert.deepEqual(leaks,[])
  assert.deepEqual(errors,[])
  console.log('PASS local worker, camera permission, WAV-only upload, release, report, replay and privacy')
} finally { await browser.close() }
