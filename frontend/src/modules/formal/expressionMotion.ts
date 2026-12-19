import model from './expressionModel.json' with { type: 'json' }
import type { Scores } from './expressionFilter'

type Shapes = Record<string, number>
type Observation = { time: number; values: number[] }

// The auxiliary model was trained on short windows of speaking faces. It has no
// surprise class, so keep the seven-class image model, especially for still faces.
export class ExpressionMotion {
  private history: Observation[] = []
  private motion = 0

  combine(image: Scores, shapes: Shapes | undefined, time: number) {
    const fallback = { scores: image, weight: 0, features: undefined }
    const last = this.history.at(-1)
    if (last && (time <= last.time || time - last.time > 0.4)) {
      this.history = []
      this.motion = 0
    }
    if (!shapes) {
      this.history = []
      this.motion = 0
      return fallback
    }
    const values = [
      ...model.pairs.map(key => (shapes[key + 'Left'] + shapes[key + 'Right']) / 2),
      ...model.single.map(key => shapes[key]),
    ]
    if (!values.every(Number.isFinite)) {
      this.history = []
      this.motion = 0
      return fallback
    }
    this.history.push({ time, values })
    this.history = this.history.filter(row => time - row.time <= 0.6)
    if (!last || this.history.length < 3 || time - this.history[0].time < 0.3) return fallback

    const columns = values.map((_, i) => this.history.map(row => row.values[i]))
    const means = columns.map(column => column.reduce((a, b) => a + b, 0) / column.length)
    const peaks = columns.map(column => Math.max(...column))
    const features = [...means, ...peaks]
    const logits = model.weights.map((row, i) =>
      row.reduce((sum, w, j) => sum + w * features[j], model.bias[i]))
    const peak = Math.max(...logits)
    const exp = logits.map(v => Math.exp(v - peak))
    const sum = exp.reduce((a, b) => a + b, 0)

    // Use movement to decide whether the speaking model applies, never as a class label.
    const jaw = columns[model.pairs.length + model.single.indexOf('jawOpen')]
    const range = Math.max(...jaw) - Math.min(...jaw)
    this.motion = Math.max(this.motion * Math.exp(-(time - last.time) / 0.4), Math.min(1, range / 0.12))
    // An ambiguous window or a mostly neutral prediction shouldn't erase a
    // distinct image expression. The image model also covers non-speaking faces.
    const confidence = Math.max(0, Math.min(1, (1 / sum - 0.3) / 0.4))
    const neutral = exp[model.labels.indexOf('neutral')] / sum
    const weight = 0.85 * this.motion * confidence * (1 - neutral)
    const combined = { ...image }
    for (const key of Object.keys(combined) as (keyof Scores)[]) {
      const i = model.labels.indexOf(key)
      const score = i < 0 ? 0 : exp[i] / sum
      combined[key] = (1 - weight) * image[key] + weight * score
    }
    return { scores: combined, weight, features }
  }
}
