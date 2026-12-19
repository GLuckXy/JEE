import { ExpressionFilter, squareCrop, type Box } from './expressionFilter'
import { analyseSpeech } from './speechEmotion'
import { sampleRate, windowSamples } from './speechFeatures'
import type { Flow, FlowPoint } from './portrait'

async function loadNet() {
  const { nets } = await import('@vladmandic/face-api')
  await nets.faceExpressionNet.loadFromUri('/assets/expression')
  return nets.faceExpressionNet
}
let loading: ReturnType<typeof loadNet> | undefined
export function prepareFlow() {
  return loading ??= loadNet().catch(error => { loading = undefined; throw error })
}

export function startFlow(stream: MediaStream) {
  const snapshot = document.createElement('canvas')
  const crop = document.createElement('canvas')
  crop.width = crop.height = 112
  let filter = new ExpressionFilter()
  let net: Awaited<ReturnType<typeof loadNet>> | undefined
  let context: AudioContext | undefined
  let analyser: AnalyserNode | undefined
  const buffer = new Float32Array(32768)
  const points: FlowPoint[] = []
  let closed = false, audio = false, last = -Infinity, count = 0
  let sums: number[] = []
  void prepareFlow().then(value => { net = value }).catch(() => {})
  // Borrow the recorder's stream. Only the recorder may stop its tracks.
  try {
    context = new AudioContext({ sampleRate })
    analyser = context.createAnalyser()
    analyser.fftSize = buffer.length
    context.createMediaStreamSource(stream).connect(analyser)
    void context.resume().catch(() => {})
  } catch { analyser = undefined }

  let voice: ReturnType<typeof analyseSpeech>
  function capture(bitmap: ImageBitmap, ms: number) {
    // Read both inputs before worker inference, even if no face is detected.
    voice = undefined
    if (analyser && context?.state === 'running' && stream.getAudioTracks().some(t => !t.muted && t.readyState === 'live')) {
      analyser.getFloatTimeDomainData(buffer)
      voice = analyseSpeech(buffer.subarray(buffer.length - Math.min(windowSamples, Math.round(ms * sampleRate / 1000))))
      audio = true
    }
    const start = Math.floor(ms / 500) * 500
    if (points.at(-1)?.[0] !== start) {
      count = 0
      sums = Array(7).fill(0)
      points.push([start, 0])
    }
    if (voice?.speaking) points[points.length - 1][1] = 1
    if (!net) return
    if (snapshot.width !== bitmap.width || snapshot.height !== bitmap.height) {
      snapshot.width = bitmap.width
      snapshot.height = bitmap.height
    }
    snapshot.getContext('2d')!.drawImage(bitmap, 0, 0)
  }

  async function analyse(ms: number, details?: { box: Box; shapes: Record<string, number> }) {
    if (!details || !net || !snapshot.width || closed) return
    const { x, y, side } = squareCrop(details.box, snapshot.width, snapshot.height)
    if (side < 1) return
    crop.getContext('2d')!.drawImage(snapshot, x, y, side, side, 0, 0, 112, 112)
    const prediction = await net.predictExpressions(crop)
    if (closed) return
    if (ms - last > 650) filter = new ExpressionFilter()
    last = ms
    const { scores: s } = filter.update(Array.isArray(prediction) ? prediction[0] : prediction, ms/1000, details.shapes, voice)
    const values = [s.neutral, s.sad, s.fearful, s.happy, s.disgusted, s.surprised, s.angry]
    if (!values.every(Number.isFinite)) return
    count++
    const bin = points[points.length - 1]
    values.forEach((value, i) => { bin[i+2] = Math.round(1000 * (sums[i] += value) / count) })
  }
  function finish(duration: number): Flow {
    closed = true
    void context?.close().catch(() => {})
    snapshot.width = crop.width = 0
    return { duration, audio, points }
  }
  return { capture, analyse, finish }
}
