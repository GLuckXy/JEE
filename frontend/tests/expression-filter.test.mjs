import test from 'node:test'
import assert from 'node:assert/strict'
import { ClipSummary, ExpressionFilter, emotionKeys, squareCrop, trackBox } from '../src/modules/formal/expressionFilter.ts'
import { ExpressionMotion } from '../src/modules/formal/expressionMotion.ts'
import model from '../src/modules/formal/expressionModel.json' with { type: 'json' }
import { analyseSpeech, fuseSpeech } from '../src/modules/formal/speechEmotion.ts'
import trees from '../src/modules/formal/boostModel.json' with { type: 'json' }
import { sampleRate, windowSamples } from '../src/modules/formal/speechFeatures.ts'

function sample(happy) {
  return { neutral: 1 - happy, happy, sad: 0, angry: 0, fearful: 0, disgusted: 0, surprised: 0 }
}

function shapes(jawOpen, pairs = {}) {
  const frame = Object.fromEntries(model.single.map(key => [key, 0]))
  for (const key of model.pairs) frame[key + 'Left'] = frame[key + 'Right'] = pairs[key] ?? 0
  return { ...frame, jawOpen }
}

const surprised = { ...sample(0), neutral: 0, surprised: 1 }
const tense = { browDown: 0.4, mouthUpperUp: 0.75, mouthLowerDown: 0.7, eyeSquint: 0.22 }

test('specialist uses three competing classes and preserves a normalized distribution', () => {
  assert.deepEqual(trees.specialist, ['fearful', 'neutral', 'sad'])
  assert.equal(trees.detail.length % trees.specialist.length, 0)
  const samples = Float32Array.from({length: windowSamples}, (_, i) => 0.2 * Math.sin(i * 0.08))
  const speech = analyseSpeech(samples)
  assert.ok(speech.speaking)
  for (const level of [0, 0.25, 0.8]) {
    const result = fuseSpeech(surprised, Array(32).fill(level), speech)
    assert.ok(Object.values(result).every(v => v >= 0 && v <= 1))
    assert.ok(Math.abs(Object.values(result).reduce((a,b) => a+b, 0) - 1) < 1e-6)
    assert.ok(result.surprised > 0)
  }
})

test('ambiguous short speech has less influence than sustained clear speech', () => {
  const ambiguous = { scores: sample(0.5), voiced: 6 }
  const clear = { scores: sample(1), voiced: 20 }
  assert.ok(fuseSpeech(sample(0), undefined, ambiguous).neutral > fuseSpeech(sample(0), undefined, clear).neutral)
})

test('summary excludes silent padding once speech is present', () => {
  const segment = new ClipSummary()
  assert.equal(segment.add(sample(0), false).key, 'neutral')
  segment.add(sample(0.8), true)
  segment.add(sample(0.6), true)
  assert.deepEqual(segment.add(sample(0), false), {key: 'happy', share: 0.7, active: 2, count: 4})
})

test('short voiced audio is insufficient for a speech summary', () => {
  const samples = Float32Array.from({length: 3600}, (_, i) => 0.15 * Math.sin(2 * Math.PI * 200 * i / sampleRate))
  assert.equal(analyseSpeech(samples)?.speaking, false)
})

test('speech rejects silence, short bursts and windows ending in silence', () => {
  const samples = new Float32Array(windowSamples)
  assert.equal(analyseSpeech(samples), undefined)
  for (let i = 0; i < sampleRate / 2; i++) samples[i] = 0.2 * Math.sin(2 * Math.PI * 200 * i / sampleRate)
  assert.equal(analyseSpeech(samples.subarray(0, 2000)), undefined)
  assert.equal(analyseSpeech(samples), undefined)
})

test('16 kHz speech features measure pitch, normalize scores and leave visual history intact', () => {
  const samples = Float32Array.from({length:windowSamples}, (_, i) => 0.15 * Math.sin(2 * Math.PI * 200 * i / sampleRate))
  const audio = analyseSpeech(samples)
  assert.equal(audio.pitch, 200)
  assert.ok(Math.abs(Object.values(audio.scores).reduce((a,b)=>a+b,0)-1) < 1e-6)
  const visual = new ExpressionFilter(), mixed = new ExpressionFilter()
  for (let i=0; i<12; i++) {
    const frame = shapes(i % 2 * 0.5, tense)
    const a = visual.update(sample(0), i/6, frame)
    const b = mixed.update(sample(0), i/6, frame, i < 10 ? audio : undefined)
    assert.ok(Math.abs(Object.values(b.scores).reduce((x,y)=>x+y,0)-1)<1e-6)
    if (i >= 10) assert.deepEqual(a.scores, b.scores)
  }
})

test('steady open mouth preserves surprise and jaw movement alone does not imply anger', () => {
  const steady = new ExpressionFilter()
  const moving = new ExpressionFilter()
  for (let i = 0; i < 12; i++) {
    const a = steady.update(surprised, i / 6, shapes(0.65))
    const b = moving.update(surprised, i / 6, shapes(i % 2 ? 0.65 : 0.1))
    assert.equal(a.scores.surprised, 1)
    assert.ok(b.scores.angry < 0.1)
    if (i >= 3) assert.equal(b.label, 'surprised')
  }
})

test('sustained brow and lip activity during speech can correct an open-mouth prediction', () => {
  const filter = new ExpressionFilter()
  let result
  for (let i = 0; i < 14; i++) {
    const jaw = [0.1, 0.4, 0.7, 0.3][i % 4]
    result = filter.update(surprised, i / 6, shapes(jaw, tense))
    assert.ok(Math.abs(Object.values(result.scores).reduce((a, b) => a + b) - 1) < 1e-6)
    assert.ok(result.scores.surprised > 0)
  }
  assert.equal(result.label, 'angry')
})

test('missing, incomplete or discontinuous landmarks discard the motion window', () => {
  for (const [time, frame] of [[0.68, undefined], [0.68, {}], [1.2, shapes(0.5, tense)], [0.1, shapes(0.4, tense)]]) {
    const motion = new ExpressionMotion()
    for (let i = 0; i < 4; i++) motion.combine(surprised, shapes(i * 0.2, tense), i / 6)
    assert.equal(motion.combine(surprised, frame, time).weight, 0)
    assert.equal(motion.combine(surprised, shapes(0.2, tense), time + 0.17).weight, 0)
  }
})

test('a one-frame spike cannot flip a settled label or rewrite chart history', () => {
  const filter = new ExpressionFilter()
  let previous
  for (let i = 0; i < 12; i++) previous = filter.update(sample(0), i / 8)
  const spike = filter.update(sample(1), 1.5)
  assert.equal(previous.scores.neutral, 1)
  assert.equal(spike.label, 'neutral')
  assert.ok(spike.scores.happy > 0 && spike.scores.happy < 0.2)
})

test('rapid alternation and prolonged ties do not produce a stable label', () => {
  const filter = new ExpressionFilter()
  for (let i = 0; i < 30; i++) assert.equal(filter.update(sample(i % 2), i / 7).label, undefined)
  for (let i = 30; i < 50; i++) filter.update(sample(1), i / 7)
  assert.equal(filter.update(sample(0.5), 50 / 7).label, 'happy')
  for (let i = 51; i < 70; i++) filter.update(sample(0.5), i / 7)
  assert.equal(filter.update(sample(0.5), 10).label, undefined)
})

test('sustained changes switch within 1.3 seconds at different sample rates', () => {
  for (const fps of [4, 6, 9]) {
    const filter = new ExpressionFilter()
    for (let i = 0; i < 2 * fps; i++) filter.update(sample(0), i / fps)
    let switched
    for (let i = 0; i < 2 * fps; i++) {
      const { scores, label } = filter.update(sample(1), 2 + i / fps)
      assert.ok(Math.abs(emotionKeys.reduce((sum, key) => sum + scores[key], 0) - 1) < 1e-6)
      if (label === 'happy') switched ??= i / fps
      if (switched !== undefined) assert.equal(label, 'happy')
    }
    assert.ok(switched >= 0.5 && switched <= 1.3)
  }
})

test('small movements are damped and sudden cuts start a new face track', () => {
  const box = { x: 0.3, y: 0.2, w: 0.2, h: 0.5 }
  const smooth = trackBox(box, { ...box, x: 0.31 }, 0.12)
  assert.ok(smooth.x > 0.3 && smooth.x < 0.305)
  assert.equal(trackBox(box, { ...box, x: 0.7 }, 0.12), undefined)
  assert.equal(trackBox(box, box, 1), undefined)
  const crop = squareCrop({ ...box, x: 0.8, y: 0 }, 1280, 720)
  assert.equal(crop.y, 0)
  assert.equal(crop.x + crop.side, 1280)
  assert.ok(crop.side >= box.h * 720)
})
