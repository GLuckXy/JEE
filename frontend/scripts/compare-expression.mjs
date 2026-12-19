// Replay identical cached MediaPipe / image predictions through two filter versions.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , cache, baseline, video] = process.argv
const labels = { ANG:'angry', DIS:'disgusted', FEA:'fearful', HAP:'happy', NEU:'neutral', SAD:'sad' }
const keys = Object.values(labels)
const load = file => JSON.parse(readFileSync(join(cache, file + '.json')))
const groups = ['hold', 'unseen', 'iom'].map(file => Object.groupBy(load(file), r => r.name))
const pcm = bytes => new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
const demo = pcm(execFileSync('ffmpeg', ['-v','error','-i',video,'-ar','16000','-ac','1','-f','f32le','-'], {maxBuffer: 4000000}))

function metrics(rows) {
  const stats = keys.map(key => {
    const tp = rows.filter(r => r.actual === key && r.predicted === key).length
    const n = rows.filter(r => r.actual === key).length
    const predicted = rows.filter(r => r.predicted === key).length
    return {key, n, tp, fp:predicted-tp, recall:tp/n, f1:2*tp/(n+predicted)}
  })
  return {correct:stats.reduce((a,b)=>a+b.tp,0), macro:stats.reduce((a,b)=>a+b.f1,0)/keys.length, stats}
}

const report = []
for (const directory of [baseline, 'src/modules/formal']) {
  const timeline = []
  const module = name => import(pathToFileURL(resolve(directory, name+'.ts')).href)
  const {ExpressionFilter, ClipSummary} = await module('expressionFilter')
  const {analyseSpeech} = await module('speechEmotion')
  function replay(rows, audio, filter, start, actual) {
    const speech = new ClipSummary(), all = new ClipSummary()
    let clip, full, score=0, stable=0
    for (const row of rows) {
      const t = row.time - start
      const end = Math.round(t * 16000)
      const voice = analyseSpeech(audio.subarray(Math.max(0,end-19200),end))
      const r = filter.update(row.raw,t,row.box.pts,voice)
      if (audio === demo) timeline.push({ t, scores:r.scores, label:r.label })
      clip = speech.add(r.scores,!!voice?.speaking)
      full = all.add(r.scores,false)
      score += r.scores[actual]
      if (r.label === actual) stable++
    }
    return {actual, predicted:clip.key, full:full.key, score:score/rows.length, stable, n:rows.length}
  }
  const sets = groups.map(g => Object.entries(g).map(([name,rows]) => {
    const [actor,,tag] = name.split('_')
    if (+actor < 1077) throw Error(name)
    const audio = pcm(readFileSync(join(cache,'pcm',name.replace(/\.flv$/,'.f32'))))
    return replay(rows,audio,new ExpressionFilter(),rows[0].time-0.01,labels[tag])
  }))
  const filter = new ExpressionFilter(), frames = load('shapes')
  const cuts = [0,1.8,4.3,6.9,9.533,13,15.833,19.12]
  const clips = ['neutral','neutral','happy','fearful','angry','disgusted','sad'].map((key,i) =>
    replay(frames.filter(r=>r.time>=cuts[i] && r.time<cuts[i+1]),demo,filter,0,key))
  const result = {directory,other:metrics(sets.slice(1).flat()),sets:sets.map(s=>metrics(s).correct),...metrics(sets.flat()),
    full:metrics(sets.flat().map(r=>({...r,predicted:r.full}))).correct,clips}
  console.log(JSON.stringify(result))
  report.push({...result,timeline,cuts})
}
if (process.argv[5]) writeFileSync(process.argv[5],JSON.stringify(report))
