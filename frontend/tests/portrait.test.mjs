import test from 'node:test'
import assert from 'node:assert/strict'
import { createCalibration, createObservation, highlights, reviewKey, writeReview, readReview, clearReviews } from '../src/modules/formal/portrait.ts'

const baseline = { brow: 0.2, eyes: 0.1, mouth: 0, head: 0.5 }
const raised = { ...baseline, brow: 0.65 }
function calibrated() {
  const calibration = createCalibration()
  for (let i = 0; i < 90; i++) calibration.collect(baseline)
  return calibration
}

test('missing faces and short answers cannot produce motion evidence', () => {
  const turn = createObservation(createCalibration())
  for (let i = 0; i < 80; i++) turn.sample(i*100, i % 2 ? raised : null)
  assert.equal(turn.result().state, 'insufficient')
  assert.deepEqual(turn.result(true).changes, [])
  assert.equal(turn.result(true).state, 'unavailable')
})

test('calibration persists between questions but motion and times do not', () => {
  const calibration = calibrated()
  const first = createObservation(calibration)
  for (let i = 0; i < 20; i++) first.sample(i*100, i < 4 || i === 8 || i === 10 ? raised : baseline)
  assert.deepEqual(first.result().changes, [{motion:'brow',startMs:0,endMs:300}])
  const second = createObservation(calibration)
  for (let i = 0; i < 15; i++) second.sample(i*100, baseline)
  assert.deepEqual(second.result(), {state:'ok',sampled:15,valid:15,changes:[]})
})

test('loss of tracking or a frame gap separates adjacent samples', () => {
  const turn = createObservation(calibrated())
  for (const t of [0,100,600,700,800,900,1000,1100,1200,1300,1400,1500])
    turn.sample(t, t === 800 ? null : t < 1100 ? raised : baseline)
  assert.deepEqual(turn.result().changes, [])
})

test('overlap with a pause takes priority and only two clips survive', () => {
  const events = [{motion:'eyes',startMs:0,endMs:300},{motion:'brow',startMs:5000,endMs:5700}]
  const clips = highlights(events, [{startMs:6000,endMs:8000},{startMs:12000,endMs:14400}])
  assert.equal(clips.length,2)
  assert.equal(clips[0].startMs,5000)
  assert.equal(clips[0].endMs,8000)
  assert.deepEqual(clips[0].labels,['眉部变化'])
  assert.equal(clips[1].startMs,12000)
})

test('user, session and turn are isolated and logout only clears the review namespace', () => {
  const data = new Map([['other', 'keep']])
  globalThis.sessionStorage = {
    get length(){return data.size}, key:i => [...data.keys()][i],
    getItem:k => data.get(k), setItem:(k,v) => data.set(k,v), removeItem:k => data.delete(k)
  }
  const key = reviewKey('a','b','c')
  assert.equal(writeReview(key, {confidence:3}),true)
  for (const parts of [['b','b','c'],['a','a','c'],['a','b','b']]) assert.deepEqual(readReview(reviewKey(...parts)),{})
  assert.equal(readReview(key).confidence,3)
  clearReviews()
  assert.deepEqual([...data], [['other','keep']])
})
