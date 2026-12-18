import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ channel:'msedge', headless:true, args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const session = { id:'recover-test',state:'READY',roleId:1,resumeId:'r',interviewerStyle:'balanced',
    remainingMillis:600000,turn:{ id:'a',text:'请简要介绍自己。',deadlineAt:0,uploadBy:0 } }
  const blobs = []
  await page.addInitScript(()=>sessionStorage.setItem('mianxu.session','fixture'))
  await page.route('**/api/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    const ok=data=>route.fulfill({json:{code:'OK',data}})
    if (path==='/api/users/me') return ok({id:'student',role:'STUDENT',nickname:'学校',status:'ACTIVE'})
    if (path==='/api/voice/status') return ok({asrConfigured:true,ttsConfigured:false})
    if (path.endsWith('/options')) return ok({roles:[{id:1,name:'后端'}],resumes:[{id:'r',label:'无项目简历'}],projects:[],asrReady:true,modelReady:true})
    if (path.endsWith('/start')) {
      session.state='RECORDING'
      session.turn.deadlineAt=Date.now()+60000
    }
    if (path.endsWith('/stop')) {
      session.state='AWAITING_AUDIO'
      session.turn.uploadBy=Date.now()+30000
    }
    if (path.endsWith('/audio')) {
      const data=req.postDataBuffer()
      const start=data.indexOf('RIFF')
      assert.ok(start>0)
      blobs.push(data.subarray(start,start+8+data.readUInt32LE(start+4)))
      if(blobs.length===1) return route.fulfill({status:503,json:{code:'FAILED',message:'模拟上传失败'}})
      session.state='READY'
      session.turn={id:'b',text:'下一题',deadlineAt:0,uploadBy:0}
    }
    return ok({...session,serverTime:Date.now()})
  })
  await page.goto((process.env.FRONTEND_URL || 'http://127.0.0.1:5183')+'/#/formal')
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await click('检查麦克风并开始')
  await click('开始录音')
  await page.waitForFunction(()=>document.querySelector('.formal-timer') || document.body.innerText.includes('录音中'))
  await page.waitForTimeout(1000)
  await click('提交本题')
  await expect(page.getByText(/录音已暂存到此浏览器/)).toBeVisible()
  await page.reload()
  await click('重试上传录音')
  await expect(page.getByRole('heading',{name:'下一题',exact:true})).toBeVisible()
  assert.equal(blobs.length,2)
  assert.ok(blobs[0].length>1000)
  assert.deepEqual(blobs[1],blobs[0])
  const count=await page.evaluate(()=>new Promise(resolve=>{
    const db=indexedDB.open('mianxu-audio')
    db.onsuccess=()=>{const result=db.result.transaction('pending').objectStore('pending').count()
      result.onsuccess=()=>resolve(result.result)}
  }))
  assert.equal(count,0)
  console.log('PASS recovered WAV after HTTP 503 and reload, identical bytes, cleared after acceptance')
} finally { await browser.close() }
