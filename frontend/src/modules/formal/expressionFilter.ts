import { ExpressionMotion } from './expressionMotion.ts'
import { fuseSpeech, type SpeechEstimate } from './speechEmotion.ts'

export const emotionKeys = ['neutral', 'happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised'] as const
export type EmotionKey = typeof emotionKeys[number]
export type Scores = Record<EmotionKey, number>
export type Box = { x: number; y: number; w: number; h: number }

// Use pixel coordinates here. A normalized square would distort faces in widescreen video.
export function squareCrop(box: Box, width: number, height: number) {
  const side = Math.min(width, height, 1.16 * Math.max(box.w * width, box.h * height))
  const x = Math.max(0, Math.min(width - side, (box.x + box.w / 2) * width - side / 2))
  const y = Math.max(0, Math.min(height - side, (box.y + box.h / 2) * height - side / 2))
  return { x, y, side }
}

export function trackBox(prev: Box, next: Box, dt: number): Box | undefined {
  const dx = next.x + (next.w - prev.w) / 2 - prev.x
  const dy = next.y + (next.h - prev.h) / 2 - prev.y
  const shift = Math.hypot(dx / prev.w, dy / prev.h)
  const scale = next.w * next.h / (prev.w * prev.h)
  if (dt <= 0 || dt > 0.65 || shift > 0.7 || scale < 0.5 || scale > 2) return

  // Follow deliberate head motion faster than small landmark fluctuations.
  const move = 1 - Math.exp(-dt / (shift > 0.12 ? 0.07 : 0.22))
  const resize = 1 - Math.exp(-dt / 0.32)
  const w = prev.w + resize * (next.w - prev.w)
  const h = prev.h + resize * (next.h - prev.h)
  const x = Math.max(0, Math.min(1 - w, prev.x + (prev.w - w) / 2 + move * dx))
  const y = Math.max(0, Math.min(1 - h, prev.y + (prev.h - h) / 2 + move * dy))
  return { x, y, w, h }
}

// Times are seconds on the source timeline. Pausing a file must not age its history.
export class ExpressionFilter {
  private motion = new ExpressionMotion()
  private lastTime?: number
  private scores?: Scores
  private count = 0
  private label?: EmotionKey
  private candidate?: { key: EmotionKey; since: number; count: number }
  private uncertainSince?: number

  update(image: Scores, time: number, shapes?: Record<string, number>, speech?: SpeechEstimate) {
    const { scores: raw, weight: motionWeight, features } = this.motion.combine(image, shapes, time)
    const dt = this.lastTime === undefined ? 0 : time - this.lastTime
    this.lastTime = time
    // Warm up with a running mean so the first prediction doesn't dominate the first second.
    // Motion predictions already summarize a temporal window. Avoid filtering them twice.
    const tau = 0.75 - 0.55 * motionWeight
    const weight = Math.max(1 / ++this.count, 1 - Math.exp(-dt / tau))
    const scores = {} as Scores
    const sum = emotionKeys.reduce((total, key) => total + raw[key], 0)
    for (const key of emotionKeys) {
      const old = this.scores?.[key] ?? 0
      scores[key] = old + weight * (raw[key] / sum - old)
    }
    // Keep a purely visual history. Silence and microphone shutdown must not
    // feed old speech predictions back into the visual filter.
    this.scores = scores
    return this.confirm(speech ? fuseSpeech(scores, features, speech) : scores, time)
  }

  private confirm(scores: Scores, time: number) {
    const [first, second] = [...emotionKeys].sort((a, b) => scores[b] - scores[a])
    const clear = scores[first] >= 0.43 && scores[first] - scores[second] >= 0.12
    if (clear && first !== this.label) {
      if (this.candidate?.key !== first) this.candidate = { key: first, since: time, count: 0 }
      this.candidate.count++
      if (this.candidate.count >= 3 && time - this.candidate.since >= 0.3) {
        this.label = first
        this.candidate = undefined
      }
    } else {
      this.candidate = undefined
    }

    // Allow a brief tie, but never keep an unsupported label indefinitely.
    if (this.label && (!clear || first !== this.label)) {
      this.uncertainSince ??= time
      if (time - this.uncertainSince >= 0.6 || scores[this.label] < 0.2) this.label = undefined
    } else {
      this.uncertainSince = undefined
    }
    return { scores, label: this.label }
  }
}

// Compare only speech windows when available. Silent clips keep their visual result.
export class ClipSummary {
  private speech = new Float64Array(emotionKeys.length)
  private all = new Float64Array(emotionKeys.length)
  private count = 0
  private active = 0

  add(scores: Scores, speaking: boolean) {
    this.count++
    if (speaking) this.active++
    emotionKeys.forEach((key, i) => {
      this.all[i] += scores[key]
      if (speaking) this.speech[i] += scores[key]
    })
    const sums = this.active ? this.speech : this.all
    const index = sums.indexOf(Math.max(...sums))
    return { key: emotionKeys[index], share: sums[index] / (this.active || this.count), active: this.active, count: this.count }
  }
}
