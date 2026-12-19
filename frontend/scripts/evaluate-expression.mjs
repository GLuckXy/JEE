// Compare modalities on identical held-out frames. Input JSON rows contain a clip
// filename, image model scores (raw), MediaPipe categories (box.pts) and time.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ClipSummary, ExpressionFilter, emotionKeys } from '../src/modules/formal/expressionFilter.ts'
import { analyseSpeech } from '../src/modules/formal/speechEmotion.ts'
import { sampleRate, windowSamples } from '../src/modules/formal/speechFeatures.ts'

const [, , trace, audioDir] = process.argv
const labels = { ANG: 'angry', DIS: 'disgusted', FEA: 'fearful', HAP: 'happy', NEU: 'neutral', SAD: 'sad' }
const samples = JSON.parse(readFileSync(trace, 'utf8'))
const totals = {}
function winner(sequence) {
  if (!sequence.length) return
  const sum = key => sequence.reduce((s, row) => s + row[key], 0)
  return emotionKeys.reduce((a, b) => sum(a) >= sum(b) ? a : b)
}
for (const [name, rows] of Object.entries(Object.groupBy(samples, row => row.name))) {
  const [actor, , tag] = name.split('_')
  if (Number(actor) < 1077) throw new Error('Expected held-out actors only')
  const bytes = readFileSync(join(audioDir, name.replace(/\.flv$/, '.f32')))
  const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const visual = new ExpressionFilter(), combined = new ExpressionFilter(), previous = new ExpressionFilter()
  const summary = new ClipSummary(), previousSummary = new ClipSummary()
  let clip, prior
  const sequence = { visual: [], voice: [], previous: [], combined: [] }
  for (const row of rows) {
    const t = row.time - rows[0].time + 0.01
    const end = Math.round(t * sampleRate)
    const audio = analyseSpeech(pcm.subarray(Math.max(0, end - windowSamples), end))
    sequence.visual.push(visual.update(row.raw, t, row.box.pts).scores)
    if (audio) sequence.voice.push(audio.scores)
    // Use the linear fusion path for every audio window, then apply the same VAD mask.
    sequence.previous.push(previous.update(row.raw, t, row.box.pts, audio && { ...audio, speaking: false }).scores)
    prior = previousSummary.add(sequence.previous.at(-1), !!audio?.speaking)
    sequence.combined.push(combined.update(row.raw, t, row.box.pts, audio).scores)
    clip = summary.add(sequence.combined.at(-1), !!audio?.speaking)
  }
  const counts = totals[tag] ??= { clips: 0, visual: 0, voice: 0, previous: 0, combined: 0, priorVAD: 0, summary: 0, fallback: 0, priorFP: 0, falseFear: 0 }
  if (prior.key === labels[tag]) counts.priorVAD++
  if (prior.key === 'fearful' && tag !== 'FEA') counts.priorFP++
  if (clip.key === labels[tag]) counts.summary++
  if (clip.key === 'fearful' && tag !== 'FEA') counts.falseFear++
  if (!clip.active) counts.fallback++
  counts.clips++
  for (const [key, values] of Object.entries(sequence)) {
    const best = winner(values)
    if (best === labels[tag]) counts[key]++
  }
}
const total = {}
for (const counts of Object.values(totals)) {
  for (const [key, value] of Object.entries(counts)) total[key] = (total[key] ?? 0) + value
}
console.table({ ...totals, total })
