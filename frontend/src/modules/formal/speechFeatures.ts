import FFT from 'fft.js'

// Shared by the offline trainer and the in-browser analyser. Input is mono, 16 kHz.
export const sampleRate = 16000
export const windowSamples = 19200
const size = 512
const step = 320
const fft = new FFT(size)
const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)))
const bands = 26
const edges = Array.from({ length: bands + 2 }, (_, i) =>
  Math.round(700 * ((1 + 7600 / 700) ** (i / (bands + 1)) - 1) * size / sampleRate))
const cosine = Array.from({ length: 13 }, (_, k) =>
  Array.from({ length: bands }, (_, i) => Math.cos(Math.PI * (k + 1) * (i + 0.5) / bands)))

// Normalized autocorrelation on a downsampled signal. Prefer the first strong peak
// over a later multiple of the same pitch period.
function pitch(frame: Float32Array) {
  const x = new Float64Array(size / 4)
  for (let i = 0; i < size; i++) x[i >> 2] += frame[i]
  const corr = new Float64Array(60)
  let peak = 0
  for (let lag = 7; lag < corr.length; lag++) {
    let dot = 0, a = 0, b = 0
    for (let i = lag; i < x.length; i++) {
      dot += x[i] * x[i - lag]
      a += x[i] ** 2
      b += x[i - lag] ** 2
    }
    corr[lag] = dot / Math.sqrt(a * b + 1e-16)
    peak = Math.max(peak, corr[lag])
  }
  for (let i = 8; i < corr.length - 1; i++) {
    if (corr[i] >= Math.max(0.48, peak * 0.9) && corr[i] > corr[i - 1] && corr[i] >= corr[i + 1]) {
      return { hz: 4000 / i, periodicity: corr[i] }
    }
  }
  return { hz: 0, periodicity: peak }
}

function spectrum(frame: Float32Array) {
  const signal = new Float64Array(size)
  const bins = fft.createComplexArray()
  for (let i = 0; i < size; i++) signal[i] = frame[i] * hann[i]
  fft.realTransform(bins, signal)
  const power = new Float64Array(size / 2)
  for (let i = 0; i < power.length; i++) power[i] = bins[2 * i] ** 2 + bins[2 * i + 1] ** 2
  const mel = Array.from({ length: bands }, (_, j) => {
    const left = edges[j], center = edges[j + 1], right = edges[j + 2]
    let energy = 0
    for (let i = left; i < center; i++) energy += power[i] * (i - left) / (center - left)
    for (let i = center; i < right; i++) energy += power[i] * (right - i) / (right - center)
    return Math.log(energy + 1e-10)
  })
  return cosine.map(row => row.reduce((sum, c, i) => sum + c * mel[i], 0))
}

function stats(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / n)
  return [mean, sd, sorted[Math.floor(0.1 * n)], sorted[Math.floor(0.9 * n)]]
}

export function speechFeatures(samples: Float32Array) {
  const frames = []
  let maxDb = -Infinity
  for (let end = samples.length; end >= size && end > samples.length - windowSamples + size; end -= step) {
    const frame = samples.subarray(end - size, end)
    let energy = 0, crossings = 0
    for (let i = 0; i < size; i++) {
      energy += frame[i] ** 2
      if (i && frame[i] * frame[i - 1] < 0) crossings++
    }
    const db = 10 * Math.log10(energy / size)
    if (!Number.isFinite(db) || db < -58) continue
    maxDb = Math.max(maxDb, db)
    frames.push({ frame, db, crossings, age: (samples.length - end) / sampleRate })
  }
  const active = frames.filter(f => f.db >= maxDb - 26)
  if (active.length < 10 || active[0].age > 0.32) return
  const voiced: number[] = []
  let recent = 0
  const rows = active.map(({ frame, db, crossings, age }) => {
    const { hz, periodicity } = pitch(frame)
    if (hz) {
      voiced.push(hz)
      if (age <= 0.36) recent++
    }
    return [db, crossings, periodicity, ...spectrum(frame)]
  })
  if (voiced.length < 6 || voiced.length < active.length * 0.18) return
  const pitchStats = stats(voiced)
  const features = rows[0].flatMap((_, i) => stats(rows.map(row => row[i])))
  features.push(...pitchStats, voiced.length / active.length)
  // Frame hop is 20 ms. Require sustained voicing plus recent activity so that
  // noise after a pause doesn't keep the preceding word in the speech summary.
  const speaking = voiced.length >= 12 && recent >= 2
  return { features, pitch: Math.round(pitchStats[0]), db: Math.round(features[0]), voiced: voiced.length, speaking }
}
