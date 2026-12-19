export const motionLabels = { brow: '眉部变化', eyes: '眼睑变化', mouth: '唇角变化', head: '头部转动' }
type Motion = keyof typeof motionLabels
export type Features = Record<Motion, number>
export type Interval = { startMs: number; endMs: number }
export type Change = Interval & { motion: Motion }
export type Portrait = {
  state: 'ok' | 'insufficient' | 'unavailable'
  sampled: number
  valid: number
  changes: Change[]
}
// Half-second bins. Time in ms, voice activity and seven relative scores in display order.
export type FlowPoint = [number, number, ...number[]]
export type Flow = { duration: number; audio: boolean; points: FlowPoint[] }
export type Review = { flow?: Flow; portrait?: Portrait; confidence?: number; composure?: number }
export type ExpressionReview = {
  contribution: number
  maximum: number
  adjustment: number
  parts?: { name: string; score: number; maximum: number; fallback: boolean }[]
  evidence: (Interval & { kind: string; points: number; quote: string; reason: string })[]
}
const motions = Object.keys(motionLabels) as Motion[]
const floors: Features = { brow: 0.18, eyes: 0.5, mouth: 0.24, head: 0.13 }

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)]
}

// Calibration is scoped to a single live camera stream. Never persist the samples.
export function createCalibration() {
  const samples: Features[] = []
  const thresholds = new Map<Motion, { center: number; gap: number }>()
  return {
    get ready() { return thresholds.size > 0 },
    collect(frame: Features) {
      if (thresholds.size) return
      samples.push(frame)
      // About ten seconds at 10 Hz. Invalid frames never enter this baseline.
      if (samples.length < 90) return
      for (const key of motions) {
        const values = samples.map(item => item[key])
        const center = median(values)
        const deviation = median(values.map(value => Math.abs(value - center)))
        thresholds.set(key, { center, gap: Math.max(floors[key], 4 * deviation) })
      }
      samples.length = 0
    },
    changed(key: Motion, value: number) {
      const threshold = thresholds.get(key)
      return threshold && Math.abs(value - threshold.center) >= threshold.gap
    },
  }
}

export function createObservation(calibration: ReturnType<typeof createCalibration>) {
  const active = new Map<Motion, Change & { count: number }>()
  const changes: Change[] = []
  let sampled = 0, valid = 0, compared = 0
  function finish(key: Motion) {
    const change = active.get(key)
    if (change && change.count >= 3 && change.endMs - change.startMs >= 180) {
      changes.push({ motion: key, startMs: change.startMs, endMs: change.endMs })
    }
    active.delete(key)
  }
  return {
    sample(ms: number, frame: Features | null) {
      sampled++
      if (frame) valid++
      if (frame && !calibration.ready) {
        calibration.collect(frame)
        return
      }
      if (frame) compared++
      for (const key of motions) {
        const last = active.get(key)
        const changed = frame && calibration.changed(key, frame[key])
        if (!changed || (last && ms - last.endMs > 350)) finish(key)
        if (!changed) continue
        const current = active.get(key)
        if (current) {
          current.count++
          current.endMs = ms
        } else active.set(key, { motion: key, count: 1, startMs: ms, endMs: ms })
      }
    },
    result(unavailable = false): Portrait {
      motions.forEach(finish)
      const state = compared >= 10 && valid >= sampled * 0.5 ? 'ok' : unavailable ? 'unavailable' : 'insufficient'
      return { state, sampled, valid, changes: state === 'ok' ? changes : [] }
    },
  }
}

export function highlights(changes: Change[], pauses: Interval[]) {
  const events = [
    ...changes.map(c => ({ ...c, labels: [motionLabels[c.motion]], pause: false })),
    ...pauses.map(p => ({ ...p, labels: [] as string[], pause: true })),
  ].sort((a,b) => a.startMs - b.startMs)
  const groups: (Interval & { labels: string[]; pause: boolean })[] = []
  for (const event of events) {
    const last = groups.at(-1)
    const tolerance = last && last.pause !== event.pause ? 1000 : 0
    if (last && event.startMs <= last.endMs + tolerance) {
      last.endMs = Math.max(last.endMs, event.endMs)
      last.labels = [...new Set([...last.labels, ...event.labels])]
      last.pause ||= event.pause
    } else groups.push(event)
  }
  const rank = (item: typeof groups[number]) => (item.pause ? 2 : 0) + Number(item.labels.length > 0)
  return groups.sort((a,b) => rank(b) - rank(a) || b.endMs - b.startMs - (a.endMs - a.startMs))
    .slice(0, 2).sort((a,b) => a.startMs - b.startMs)
}

const prefix = 'mianxu.review.v1.'
export function reviewKey(user: string, session: string, turn: string) {
  return prefix + JSON.stringify([user, session, turn])
}
export function readReview(key: string): Review {
  try {
    return JSON.parse(sessionStorage.getItem(key) || '{}') ?? {}
  } catch { return {} }
}
export function writeReview(key: string, review: Review) {
  try {
    sessionStorage.setItem(key, JSON.stringify(review))
    return true
  } catch { return false }
}
export function clearReviews() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key)
    }
  } catch { /* Storage may be disabled by the browser. */ }
}
