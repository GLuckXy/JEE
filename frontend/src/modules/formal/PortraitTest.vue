<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ClipSummary, ExpressionFilter, squareCrop, trackBox, type Box, type EmotionKey, type Scores } from './expressionFilter'
import { useTestSpeech } from './useTestSpeech'

type Source = 'camera' | 'file'
type Point = { t: number; scores: Scores }
const labels = {
  neutral: ['中性', '面部较放松，眉眼和嘴角变化较小。'],
  happy: ['开心', '常见特征是嘴角上扬、脸颊抬起。'],
  sad: ['悲伤', '常见特征是内眉抬起、嘴角下垂。'],
  angry: ['愤怒', '常见特征是眉头紧锁、眼周收紧或上唇抬起。'],
  fearful: ['恐惧', '常见特征是眼睛睁大、嘴角横向拉伸。'],
  disgusted: ['厌恶', '常见特征是鼻部皱起、上唇抬高。'],
  surprised: ['惊讶', '常见特征是眉毛抬高、眼睛睁大、嘴巴张开。'],
}
const colors: Record<EmotionKey, string> = {
  neutral: '#a9c6f5',
  sad: '#b9a4e6',
  fearful: '#7fd3bd',
  happy: '#ffd166',
  disgusted: '#f6a35c',
  surprised: '#f78fb3',
  angry: '#e96b6b',
}
const stackOrder: EmotionKey[] = ['neutral', 'sad', 'fearful', 'happy', 'disgusted', 'surprised', 'angry']

const video = ref<HTMLVideoElement>()
const fileInput = ref<HTMLInputElement>()
const ratio = ref(4 / 3)
function resize() {
  const el = video.value
  if (el?.videoHeight) ratio.value = el.videoWidth / el.videoHeight
}
const boxes = ref<Box[]>([])
const scores = ref<Scores>()
const top = ref<EmotionKey>()
const source = ref<Source | null>(null)
const active = computed(() => source.value !== null)
const status = ref('摄像头未开启')
const error = ref('')
const points = ref<Point[]>([])
const fileName = ref('')
const duration = ref(0)
const currentTime = ref(0)
const playing = ref(false)
const muted = ref(true)
const speech = useTestSpeech()
const { state: speechState, message: speechMessage, estimate: voice } = speech
const speechEnabled = computed(() => speechState.value === 'ready' || speechState.value === 'loading')
let currentFile: File | undefined
let speechRevision = 0
let summary = new ClipSummary()
const segment = ref<ReturnType<ClipSummary['add']>>()
function resetSummary() {
  summary = new ClipSummary()
  segment.value = undefined
}

function toggleSpeech() {
  speechRevision++
  resetSummary()
  clearPrediction()
  if (speechEnabled.value) speech.stop()
  else if (source.value === 'camera') void speech.openMicrophone()
  else if (currentFile) void speech.loadFile(currentFile, duration.value, video.value?.currentTime ?? 0)
}
let revision = 0
let timeline = 0
let release: (() => void) | undefined
let model: ReturnType<typeof loadModel> | undefined
let objectUrl: string | undefined
let sessionStart = 0

async function loadModel() {
  const { nets } = await import('@vladmandic/face-api')
  await nets.faceExpressionNet.loadFromUri('/assets/expression')
  return nets.faceExpressionNet
}

function clearPrediction() {
  voice.value = undefined
  scores.value = undefined
  top.value = undefined
}

function resetTimeline(time = 0) {
  timeline++
  resetSummary()
  speech.reset(time)
  boxes.value = []
  clearPrediction()
  points.value = []
}

function stop() {
  revision++
  currentFile = undefined
  speech.stop()
  release?.()
  release = undefined
  const el = video.value
  if (el) {
    el.pause()
    el.srcObject = null
    if (el.hasAttribute('src')) {
      el.removeAttribute('src')
      el.load()
    }
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl)
    objectUrl = undefined
  }
  source.value = null
  resetTimeline()
  fileName.value = ''
  duration.value = 0
  currentTime.value = 0
  playing.value = false
  muted.value = true
  status.value = '摄像头未开启'
  error.value = ''
}

async function runEngine(run: number, fail: (msg: string) => void, opts: {
  time: () => number
  ready: () => boolean
  cleanup: () => void
}) {
  const el = video.value!
  const snapshot = document.createElement('canvas')
  const crop = document.createElement('canvas')
  crop.width = crop.height = 112
  let timer = 0
  let worker: Worker | undefined
  let stopped = false
  let inFlight = false
  let lastMedia = -1
  let pendingTime = 0
  let pendingTimeline = timeline
  let lastSpeechRevision = speechRevision
  let hold: { box: Box; at: number } | undefined
  let filter = new ExpressionFilter()
  const releaseAll = () => {
    if (stopped) return
    stopped = true
    window.clearTimeout(timer)
    worker?.terminate()
    worker = undefined
    opts.cleanup()
  }
  release = releaseAll
  const failure = () => fail('本地模型加载或推理失败，请使用新版 Chrome 或 Edge 重试。')
  try {
    model ??= loadModel().catch(e => { model = undefined; throw e })
    const classifier = await model
    if (run !== revision || stopped) return
    worker = new Worker(new URL('./portrait.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = failure
    const schedule = () => { if (!stopped && run === revision) timer = window.setTimeout(sample, 110) }
    async function sample() {
      if (run !== revision || stopped) return
      if (inFlight) return schedule()
      if (!opts.ready()) return schedule()
      try {
        const mediaTime = opts.time()
        const reset = pendingTimeline !== timeline
        if (reset) {
          hold = undefined
          pendingTimeline = timeline
        } else if (mediaTime <= lastMedia) return schedule()
        lastMedia = mediaTime
        pendingTime = mediaTime
        snapshot.width = el.videoWidth
        snapshot.height = el.videoHeight
        snapshot.getContext('2d')!.drawImage(el, 0, 0)
        const bitmap = await createImageBitmap(snapshot)
        if (run !== revision || stopped) { bitmap.close(); return }
        inFlight = true
        worker!.postMessage({ type: 'boxes', bitmap, reset, time: performance.now() }, [bitmap])
      } catch { failure() }
    }
    worker.onmessage = async ({ data }) => {
      if (run !== revision || stopped) return
      if (data.type === 'unavailable') return failure()
      if (data.type === 'ready') {
        if (source.value === 'file') {
          status.value = '等待识别'
          try { await el.play() } catch {
            if (run === revision) status.value = '请点击播放'
          }
        }
        return sample()
      }
      inFlight = false
      if (pendingTimeline !== timeline) return schedule()
      const detected = (data.boxes ?? []) as Box[]
      const faces = detected.filter(b => b.w >= 0.07 && b.h >= 0.1).sort((a, b) => b.w * b.h - a.w * a.h)
      const primary = faces[0]
      // Only treat a second box as another person when it is comparable in size to the main face.
      const multi = !!primary && faces.length > 1 && faces[1].w >= primary.w * 0.5
      if (multi) {
        hold = undefined
        boxes.value = faces
        clearPrediction()
        status.value = '请保持单人入镜'
      } else if (!primary) {
        // A blink, a hand or motion blur can drop the face for a sample or two; keep the last box briefly.
        if (hold && pendingTime - hold.at <= 0.45) {
          boxes.value = [hold.box]
        } else {
          hold = undefined
          boxes.value = []
          clearPrediction()
          status.value = detected.length === 0 ? '未检测到人脸' : '请靠近摄像头'
        }
      } else {
        const tracked = hold && trackBox(hold.box, primary, pendingTime - hold.at)
        if (!tracked || lastSpeechRevision !== speechRevision) {
          lastSpeechRevision = speechRevision
          filter = new ExpressionFilter()
          clearPrediction()
        }
        const box = tracked ?? primary
        hold = { box, at: pendingTime }
        boxes.value = [box]
        try {
          const { width, height } = snapshot
          const { x, y, side } = squareCrop(box, width, height)
          crop.getContext('2d')!.drawImage(snapshot, x, y, side, side, 0, 0, 112, 112)
          const audio = speech.sample(pendingTime)
          const result = await classifier.predictExpressions(crop)
          if (run !== revision || stopped) return
          if (pendingTimeline !== timeline || lastSpeechRevision !== speechRevision) return schedule()
          voice.value = speechState.value === 'ready' ? audio : undefined
          const current = filter.update(Array.isArray(result) ? result[0] : result, pendingTime, data.shapes, voice.value)
          scores.value = current.scores
          top.value = current.label
          status.value = '正在识别'
          points.value.push({ t: pendingTime, scores: current.scores })
          segment.value = summary.add(current.scores, !!voice.value)
        } catch { return failure() }
      }
      if (source.value === 'file') {
        if (el.ended) status.value = '视频播放结束'
        else if (el.paused) status.value = '已暂停'
      }
      schedule()
    }
    worker.postMessage({ type: 'init' })
  } catch {
    failure()
  }
}

async function start() {
  if (source.value) stop()
  const run = ++revision
  source.value = 'camera'
  error.value = ''
  status.value = '等待摄像头授权…'
  const fail = (msg: string) => {
    if (run !== revision) return
    stop()
    error.value = msg
  }
  const el = video.value!
  muted.value = true
  el.muted = true
  el.loop = false
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 } }, audio: false })
  } catch { return fail('无法开启摄像头，请检查浏览器权限和设备占用情况。') }
  const disconnect = () => stream.getTracks().forEach(t => t.stop())
  if (run !== revision) return disconnect()
  stream.getVideoTracks()[0].onended = () => fail('摄像头已断开，请重新连接。')
  try {
    el.srcObject = stream
    await el.play()
  } catch {
    disconnect()
    return fail('无法播放摄像头画面，请重试。')
  }
  if (run !== revision) { disconnect(); return }
  sessionStart = performance.now()
  points.value = []
  status.value = '加载本地模型…'
  await runEngine(run, fail, {
    time: () => (performance.now() - sessionStart) / 1000,
    ready: () => true,
    cleanup: disconnect,
  })
}

function pickFile() {
  fileInput.value?.click()
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('video/') && !/\.(mp4|m4v|webm|mov|ogv|ogg)$/i.test(file.name)) {
    error.value = '请选择视频文件（如 MP4、WebM、MOV）。'
    return
  }
  if (source.value) stop()
  const run = ++revision
  source.value = 'file'
  error.value = ''
  status.value = '加载视频…'
  fileName.value = file.name
  const el = video.value!
  muted.value = false
  el.muted = false
  el.loop = false
  el.srcObject = null
  objectUrl = URL.createObjectURL(file)
  el.src = objectUrl
  try {
    await new Promise<void>((resolve, reject) => {
      const ok = () => { cleanup(); resolve() }
      const bad = () => { cleanup(); reject(new Error('load')) }
      const cleanup = () => {
        el.removeEventListener('loadedmetadata', ok)
        el.removeEventListener('error', bad)
      }
      el.addEventListener('loadedmetadata', ok)
      el.addEventListener('error', bad)
      el.load()
    })
  } catch {
    if (run === revision) {
      stop()
      error.value = '无法读取该视频文件，请更换浏览器支持的格式。'
    }
    return
  }
  if (run !== revision) return
  if (!el.videoWidth || !el.videoHeight) {
    stop()
    error.value = '该文件不包含可播放的视频画面。'
    return
  }
  duration.value = Number.isFinite(el.duration) ? el.duration : 0
  currentFile = file
  void speech.loadFile(file, duration.value, 0)
  ratio.value = el.videoWidth / el.videoHeight
  points.value = []
  currentTime.value = 0
  status.value = '加载本地模型…'
  const fail = (msg: string) => {
    if (run !== revision) return
    stop()
    error.value = msg
  }
  await runEngine(run, fail, {
    time: () => el.currentTime,
    ready: () => !el.seeking && !el.paused && !el.ended && el.readyState >= 2,
    cleanup: () => {},
  })
}

function onPlay() {
  if (source.value !== 'file') return
  playing.value = true
  if (status.value === '已暂停' || status.value === '视频播放结束') status.value = '正在识别'
}
function onPause() {
  if (source.value !== 'file') return
  playing.value = false
  if (!video.value?.ended) status.value = '已暂停'
}
function onEnded() {
  if (source.value !== 'file') return
  playing.value = false
  status.value = '视频播放结束'
}
function onTimeUpdate() {
  if (source.value !== 'file') return
  currentTime.value = video.value?.currentTime ?? 0
}
function togglePlay() {
  const el = video.value
  if (!el || source.value !== 'file') return
  if (el.paused || el.ended) {
    if (el.ended || (duration.value > 0 && el.currentTime >= duration.value - 0.05)) {
      resetTimeline()
      currentTime.value = 0
      el.currentTime = 0
    }
    el.play().catch(() => { error.value = '视频播放失败，请重试。' })
  } else el.pause()
}
function seek(event: Event) {
  const el = video.value
  if (!el || source.value !== 'file') return
  const t = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(t)) return
  currentTime.value = t
  resetTimeline(t)
  el.currentTime = t
  status.value = el.paused ? '已暂停' : '正在识别'
}
function toggleMuted() {
  const el = video.value
  if (!el || source.value !== 'file') return
  muted.value = !muted.value
  el.muted = muted.value
}
function restart() {
  const el = video.value
  if (!el || source.value !== 'file') return
  resetTimeline()
  currentTime.value = 0
  el.currentTime = 0
  el.play().catch(() => { error.value = '视频播放失败，请重试。' })
}

function fmtClock(t: number) {
  if (!Number.isFinite(t) || t < 0) t = 0
  const s = Math.floor(t)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
function axisTime(t: number, maxT: number) {
  if (maxT < 60) return `${Math.round(t)}s`
  const s = Math.round(t)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
function niceStep(max: number) {
  const raw = max / 5
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / power
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * power
}

const W = 680
const H = 250
const PAD = { l: 42, r: 14, t: 16, b: 28 }
const plotW = W - PAD.l - PAD.r
const plotH = H - PAD.t - PAD.b
const yTicks = [0, 25, 50, 75, 100]

const clockText = computed(() => {
  if (source.value === 'file') return `${fmtClock(currentTime.value)} / ${fmtClock(duration.value)}`
  if (source.value === 'camera') {
    const last = points.value.at(-1)?.t
    return last === undefined ? '00:00' : fmtClock(last)
  }
  return '--:--'
})

const chart = computed(() => {
  const all = points.value
  if (all.length < 2) return null
  const stride = Math.max(1, Math.ceil(all.length / 360))
  const pts = stride === 1 ? all : all.filter((_, i) => i % stride === 0 || i === all.length - 1)
  const lastT = all[all.length - 1].t
  const maxT = source.value === 'file' && duration.value > 0 ? duration.value : Math.max(10, Math.ceil(lastT))
  const step = niceStep(maxT)
  const xTicks: { v: number; label: string }[] = []
  for (let t = 0; t <= maxT + step * 0.001; t += step) xTicks.push({ v: t, label: axisTime(t, maxT) })
  const x = (t: number) => PAD.l + (Math.min(Math.max(t, 0), maxT) / maxT) * plotW
  const y = (v: number) => PAD.t + (1 - v) * plotH
  const bands: { key: EmotionKey; color: string; d: string; thick: number; label?: { x: number; y: number; text: string } }[] = []
  let lower = new Array(pts.length).fill(0)
  for (const key of stackOrder) {
    const upper = lower.map((lo, i) => lo + pts[i].scores[key])
    let d = ''
    for (let i = 0; i < pts.length; i++) d += `${i ? 'L' : 'M'}${x(pts[i].t).toFixed(1)},${y(upper[i]).toFixed(1)}`
    for (let i = pts.length - 1; i >= 0; i--) d += `L${x(pts[i].t).toFixed(1)},${y(lower[i]).toFixed(1)}`
    d += 'Z'
    let bestI = 0
    let bestThick = 0
    for (let i = 0; i < pts.length; i++) {
      const thick = upper[i] - lower[i]
      if (thick > bestThick) { bestThick = thick; bestI = i }
    }
    bands.push({
      key, color: colors[key], d, thick: bestThick,
      label: bestThick * plotH >= 18
        ? {
            x: Math.min(PAD.l + plotW - 22, Math.max(PAD.l + 22, x(pts[bestI].t))),
            y: y((upper[bestI] + lower[bestI]) / 2),
            text: labels[key][0],
          }
        : undefined,
    })
    lower = upper
  }
  const labelled = new Set(
    [...bands].filter(b => b.label).sort((a, b) => b.thick - a.thick).slice(0, 3).map(b => b.key),
  )
  return {
    bands: bands.map(({ key, color, d }) => ({ key, color, d })),
    labels: bands
      .filter(b => labelled.has(b.key) && b.label)
      .map(b => ({ key: b.key, x: b.label!.x, y: b.label!.y, text: b.label!.text })),
    xTicks, x, y,
  }
})

window.addEventListener('pagehide', stop)
onBeforeUnmount(() => { stop(); window.removeEventListener('pagehide', stop) })
</script>

<template>
  <main>
    <header>
      <div><small>面序 / 摄像头调试</small><h1>表情识别测试</h1></div>
      <div class="actions">
        <button v-if="source === 'camera'" class="stop" @click="stop">关闭摄像头</button>
        <button v-else @click="start">开启摄像头</button>
        <button class="ghost" @click="pickFile">{{ source === 'file' ? '更换视频' : '导入视频' }}</button>
        <button v-if="source === 'file'" class="stop" @click="stop">关闭视频</button>
      </div>
    </header>
    <input ref="fileInput" class="file-input" type="file" accept="video/*" @change="onFileChange">
    <section>
      <div class="screen" :class="{ idle: !active }">
        <div class="frame" :style="{width: 'min(100%, ' + 52 * ratio + 'vh)', aspectRatio: ratio}">
          <video ref="video" :class="{ file: source === 'file' }" :muted="muted" playsinline aria-label="画面预览" @resize="resize" @loadedmetadata="resize"
            @play="onPlay" @pause="onPause" @ended="onEnded" @timeupdate="onTimeUpdate"></video>
          <div v-for="(box,i) in boxes" :key="i" class="box" :style="{
            left: (source === 'file' ? box.x : 1-box.x-box.w)*100+'%', top: box.y*100+'%', width: box.w*100+'%', height: box.h*100+'%'
          }"></div>
        </div>
        <div v-if="!active" class="empty">
          <svg viewBox="0 0 48 48" width="50" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M5 16V6h10m18 0h10v10M5 32v10h10m18 0h10V32M17 19v3m14-3v3m-14 7q7 8 14 0"/>
          </svg>
          <span>开启摄像头或导入视频后，请正对镜头并保持单人入镜</span>
        </div>
        <div v-if="active" class="tag">{{ status }}</div>
        <div v-if="top" class="caption">
          <strong>{{ labels[top][0] }}</strong>
          <span>{{ labels[top][1] }}</span>
        </div>
      </div>
      <div v-if="source === 'file'" class="player">
        <button class="play" :aria-label="playing ? '暂停视频' : '播放视频'" @click="togglePlay">{{ playing ? '暂停' : '播放' }}</button>
        <input class="seek" type="range" min="0" :max="duration || 0" step="0.01" :value="currentTime" aria-label="视频进度" @input="seek">
        <span class="clock">{{ fmtClock(currentTime) }} / {{ fmtClock(duration) }}</span>
        <button class="ghost small" :aria-label="muted ? '开启声音' : '静音'" @click="toggleMuted">{{ muted ? '开启声音' : '静音' }}</button>
        <button class="ghost small" @click="restart">重播</button>
      </div>
      <p v-if="fileName" class="file-name" :title="fileName">{{ fileName }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="active" class="speech">
        <div>
          <strong>语音情感</strong>
          <b v-if="voice" class="voice-label">{{ labels[voice.label][0] }} · {{ (voice.scores[voice.label] * 100).toFixed(1) }}%</b>
          <span v-else>{{ speechState === 'loading' ? '正在准备音频…' : speechMessage ||
            (speechEnabled ? '等待有效语音' : '已关闭') }}</span>
          <small v-if="voice">音高 {{ voice.pitch }} Hz · 电平 {{ voice.db }} dBFS · 已接入声画分析</small>
          <small v-else>{{ source === 'file' ? '播放静音不影响音轨分析' : '开启后才会使用麦克风' }}，当前仅分析画面。</small>
        </div>
        <button class="ghost small" :aria-pressed="speechEnabled" @click="toggleSpeech">
          {{ speechEnabled ? '关闭' : '开启' }}{{ source === 'file' ? '音轨分析' : '麦克风分析' }}
        </button>
      </div>
      <div class="summary">
        <h2>{{ voice ? '声画融合分数' : '表情分类分数' }}</h2>
        <b>{{ top && scores ? labels[top][0] + ' · ' + (scores[top]*100).toFixed(1) + '%' : scores ? '尚无稳定表情' : '等待识别' }}</b>
      </div>
      <div class="list">
        <div v-for="(label,key) in labels" :key="key" class="row" :class="{ best: key === top }">
          <div class="name"><i class="dot" :style="{ background: colors[key] }"></i>{{ label[0] }}</div>
          <div class="track"><div :style="{width: (scores?.[key] ?? 0)*100+'%', background: colors[key]}"></div></div>
          <span>{{ scores ? (scores[key]*100).toFixed(1)+'%' : '—' }}</span>
        </div>
      </div>
    </section>
    <section class="flow">
      <div class="flow-head">
        <div>
          <h2>情绪流图</h2>
          <small>有有效语音时结合音高、能量和音色，其他时段仅使用画面。</small>
        </div>
        <span class="clock">{{ clockText }}</span>
      </div>
      <div v-if="segment" class="segment">
        <span>{{ segment.active ? '发声时段汇总' : '画面汇总' }}
          <b>{{ labels[segment.key][0] }} · {{ (segment.share * 100).toFixed(1) }}%</b>
        </span>
        <span>有效发声采样 {{ segment.active }} / {{ segment.count }}</span>
      </div>
      <div class="chart-wrap">
        <svg v-if="chart" class="chart" :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="情绪流图">
          <g class="grid">
            <template v-for="v in yTicks" :key="v">
              <line :x1="PAD.l" :x2="W - PAD.r" :y1="chart.y(v / 100)" :y2="chart.y(v / 100)"></line>
              <text :x="PAD.l - 8" :y="chart.y(v / 100) + 4" text-anchor="end">{{ v }}%</text>
            </template>
          </g>
          <g>
            <path v-for="b in chart.bands" :key="b.key" :d="b.d" :fill="b.color" :stroke="b.color" stroke-width="0.6"></path>
          </g>
          <line v-if="source === 'file' && duration > 0 && currentTime > 0" class="playhead"
            :x1="chart.x(currentTime)" :x2="chart.x(currentTime)" :y1="PAD.t" :y2="PAD.t + plotH"></line>
          <g class="band-labels">
            <text v-for="b in chart.labels" :key="b.key" :x="b.x" :y="b.y" text-anchor="middle" dominant-baseline="middle">{{ b.text }}</text>
          </g>
          <g class="axis">
            <text v-for="tick in chart.xTicks" :key="tick.v" :x="chart.x(tick.v)" :y="H - 8" text-anchor="middle">{{ tick.label }}</text>
          </g>
        </svg>
        <div v-else class="chart-empty">
          <span>开启摄像头或导入视频后，情绪流会随时间展开</span>
        </div>
      </div>
    </section>
    <footer>音视频仅在浏览器本地处理，不保存、不上传。百分比为模型相对分数，无法确认真实情绪，不参与面试评分。</footer>
  </main>
</template>

<style scoped>
main { max-width: 760px; padding: 24px 16px; margin: auto; font: 14px/1.5 system-ui, sans-serif; color: #0b1633; }
header,.summary,.caption,.flow-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }
header { margin-bottom: 16px; flex-wrap: wrap; }
.actions { display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
small,b,.best { color: #1d4ed8; font-weight: 650; }
h1,h2 { margin:0; font-size:clamp(21px,4vw,27px); }
h2 { font-size:16px; }
button { background:#2156f5; color:white; padding:11px 16px; border:0; border-radius:9px; cursor:pointer; font:inherit; font-weight:600; }
button:hover { filter:brightness(.9); }
.stop { background:#283852; }
.ghost { background:#eef3ff; color:#1d4ed8; }
.small { padding:7px 12px; font-size:13px; }
.file-input { display:none; }
section { padding:14px; background:white; border:1px solid #e1e6ee; border-radius:18px; }
section + section { margin-top:14px; }
.screen { position:relative; overflow:hidden; border-radius:11px; background:#101d35; color:white; display:grid; justify-items:center; }
.idle { aspect-ratio:16/9; }
.frame { position:relative; }
.idle .frame { position:absolute; visibility:hidden; }
video { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; transform:scaleX(-1); }
video.file { transform:none; }
.box { position:absolute; box-sizing:border-box; border:2px solid #49ffcd; border-radius:8px; box-shadow:0 0 0 1px #043e5055; }
.empty { position:absolute; inset:0; display:grid; justify-items:center; align-content:center; gap:15px; color:#d2def8; font-size:13px; }
.tag { position:absolute; top:10px; left:10px; padding:5px 10px; font-size:12px; border-radius:6px; background:#081830cd; }
.caption { position:absolute; bottom:0; left:0; right:0; padding:32px 16px 12px; background:linear-gradient(transparent,#000b); justify-content:flex-start; font-size:13px; }
strong { font-size:20px; white-space:nowrap; }
.player { display:flex; align-items:center; gap:10px; margin-top:12px; padding:0 4px; }
.play { padding:7px 12px; font-size:13px; min-width:58px; }
.seek { flex:1; min-width:0; accent-color:#2156f5; }
.clock { font-variant-numeric:tabular-nums; color:#566582; font-size:12px; white-space:nowrap; }
.file-name { margin:8px 4px 0; font-size:12px; color:#566582; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.summary { margin:18px 8px 12px; }
.speech { display:flex; align-items:center; justify-content:space-between; gap:10px; background:#f3f7ff; border-radius:10px; padding:12px; margin-top:12px; }
.speech strong { font-size:14px; margin-right:10px; }
.speech span,.speech small { color:#566582; font-size:12px; font-weight:400; }
.speech small { display:block; margin-top:3px; font-variant-numeric:tabular-nums; }
.speech button { flex:none; background:white; border:1px solid #dce6fa; }
.list { display:grid; grid-template-columns:1fr 1fr; gap:10px 36px; padding:0 8px 8px; }
.row { display:grid; align-items:center; grid-template-columns:62px 1fr 56px; font-variant-numeric:tabular-nums; }
.row span { text-align:right; }
.name { display:flex; align-items:center; gap:6px; }
.dot { width:9px; height:9px; border-radius:50%; flex:none; }
.track,.track div { height:7px; border-radius:5px; background:#e9eef6; }
.track div { transition:width .2s linear; }
.best .name { color:#1d4ed8; font-weight:650; }
.flow-head { align-items:flex-end; padding:4px 8px 10px; }
.segment { display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px; padding:0 8px 10px; color:#566582; font-size:13px; }
.segment b { margin-left:6px; }
.flow-head small { display:block; margin-top:2px; color:#566582; font-size:12px; font-weight:400; }
.chart-wrap { border-radius:11px; background:#f8fafd; border:1px solid #e7ecf4; overflow:hidden; }
.chart { display:block; width:100%; height:auto; }
.grid line { stroke:#e3e9f2; stroke-width:1; }
.grid text, .axis text { fill:#6b7a96; font-size:11px; font-variant-numeric:tabular-nums; }
.band-labels text { fill:#1c2a45; font-size:12px; font-weight:650; pointer-events:none; }
.playhead { stroke:#0b1633; stroke-width:1.2; stroke-dasharray:3 3; opacity:.35; }
.chart-empty { min-height:210px; display:grid; place-items:center; color:#7a88a3; font-size:13px; padding:16px; text-align:center; }
footer { margin:14px 4px; color:#566582; font-size:13px; }
p { color:#ac3434; }
@media(max-width:560px){ .list { grid-template-columns:1fr; } section{padding:8px} header{align-items:flex-start} }
</style>
