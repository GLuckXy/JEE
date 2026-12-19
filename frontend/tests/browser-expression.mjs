import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const url = (process.env.FRONTEND_URL || 'http://127.0.0.1:5173') + '/assets/portrait-test.html'
const fixture = (await readFile(process.env.PORTRAIT_FIXTURE)).toString('base64')
const browser = await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
try {
  const page = await browser.newPage()
  const leaks = []
  page.on('request', req => {
    if (req.method() !== 'GET' || (req.url().startsWith('http') && new URL(req.url()).origin !== new URL(url).origin)) leaks.push(req.url())
  })
  page.on('pageerror', err => console.error(err.message))
  page.on('console', m => { if(m.type()==='error') console.log(m.text().slice(0,180)) })
  await page.addInitScript(src => {
    navigator.mediaDevices.getUserMedia = async options => {
      if (options.audio) {
        window.micRequests = (window.micRequests ?? 0) + 1
        if (!window.grantMic) throw new Error('Denied')
        const audio = new AudioContext()
        const tone = audio.createOscillator()
        tone.frequency.value = 200
        const stream = audio.createMediaStreamDestination()
        tone.connect(stream)
        tone.start()
        window.mic = stream.stream.getAudioTracks()[0]
        window.toneContext = audio
        return stream.stream
      }
      const img = new Image()
      img.src = 'data:image/jpeg;base64,' + src
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 480
      const ctx = canvas.getContext('2d')
      setInterval(() => {
        ctx.fillRect(0,0,640,480)
        if (!window.blank) ctx.drawImage(img,90,0,480,600)
      },50)
      const stream = canvas.captureStream(20)
      window.track = stream.getVideoTracks()[0]
      return stream
    }
  },fixture)
  await page.goto(url)
  await page.getByText('开启摄像头',{exact:true}).click()
  await page.locator('.best, [role=alert]').first().waitFor({timeout:25000})
  assert.equal(await page.locator('[role=alert]').count(),0)
  assert.equal(await page.locator('.box').count(),1)
  const frame = await page.locator('video').boundingBox()
  assert.ok(Math.abs(frame.width / frame.height - 4/3) < 0.01)
  const scores = (await page.locator('.row span').allTextContents()).map(parseFloat)
  console.log(await page.locator('.caption').innerText(), scores)
  assert.equal(scores.length,7)
  assert.ok(Math.abs(scores.reduce((a,b)=>a+b,0)-100)<0.5)
  await page.screenshot({path:'test-results/portrait-test.png',fullPage:true})
  assert.equal(await page.evaluate(()=>window.micRequests ?? 0),0)
  await page.getByText('开启麦克风分析').click()
  await page.getByText(/无法使用麦克风/).waitFor()
  assert.equal(await page.evaluate(()=>window.track.readyState),'live')
  await page.evaluate(()=>{window.grantMic=true})
  await page.getByText('开启麦克风分析').click()
  await page.locator('.voice-label').waitFor({timeout:8000})
  await page.getByText('关闭麦克风分析').click()
  assert.equal(await page.evaluate(()=>window.mic.readyState),'ended')
  assert.equal(await page.locator('.voice-label').count(),0)
  await page.evaluate(()=>window.toneContext.close())
  await page.evaluate(()=>{window.blank=true})
  await page.getByText('未检测到人脸').waitFor({timeout:8000})
  assert.equal(await page.locator('.best,.box').count(),0)
  await page.getByText('关闭摄像头').click()
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  assert.deepEqual(leaks,[])
  console.log('PASS')
} finally { await browser.close() }
