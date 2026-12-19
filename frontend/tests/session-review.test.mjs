import test from 'node:test'
import assert from 'node:assert/strict'
import {quoteRange,sessionRows,suggestions} from '../src/modules/formal/sessionReview.ts'

const rhythm = {recordingMs:4000, effectiveSpeechMs:3000, available:true, score:80, fillerCount:4,
  longPauses:[{startMs:1000,endMs:2800}],timings:[{startMs:100,endMs:900},{startMs:2800,endMs:3700}]}
const answer = {id:'a',position:1,sourceId:'turn',text:'我负责接口。\n验证了响应。',rhythm}
test('quoted evidence selects the exact sentence or consecutive sentences',()=>{
  assert.deepEqual(quoteRange(answer,'验证了'),rhythm.timings[1])
  assert.deepEqual(quoteRange(answer,'接口。\n验证'),{startMs:100,endMs:3700})
})
test('duplicate, missing or invalid timing cannot produce a guessed timestamp',()=>{
  assert.equal(quoteRange({...answer,text:'重复\n重复'},'重复'),undefined)
  assert.equal(quoteRange(answer,'未提及'),undefined)
  for(const change of [{recordingMs:3100},{timings:[]},{timings:rhythm.timings.toReversed()}])
    assert.equal(quoteRange({...answer,rhythm:{...rhythm,...change}},'验证'),undefined)
})
test('follow-ups retain their own rhythm but never count as another group score',()=>{
  const marks=['met','partial'].map((verdict,i)=>({group:1,criterion:{id:'expression'+(i+1),dimension:'expression'},finding:{verdict}}))
  const rows=sessionRows([answer,{...answer,id:'b',followUp:true},{...answer,position:2,id:'c',rhythm:null}],marks)
  assert.deepEqual(rows.map(row=>row.score),[75,null,null])
  assert.deepEqual(rows.map(row=>row.share),[75,75,null])
  assert.match(suggestions(rows)[0].text,/具体例子/)
  assert.deepEqual(suggestions([]),[])
})
test('old report weights normalize without division by zero',()=>{
  const answers=[30,0].map(maximum=>({...answer,evaluation:{expressionReview:{maximum,contribution:15}}}))
  assert.deepEqual(sessionRows(answers,[]).map(row=>row.score),[50,null])
})
