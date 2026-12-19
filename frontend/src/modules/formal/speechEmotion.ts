import model from './speechModel.json' with { type: 'json' }
import trees from './boostModel.json' with { type: 'json' }
import { speechFeatures } from './speechFeatures.ts'
import type { EmotionKey, Scores } from './expressionFilter'

function predict(features: number[], params: typeof model.voice) {
  const x = features.map((v, i) => Math.max(-4, Math.min(4, (v - params.mean[i]) / params.scale[i])))
  const logits = params.weights.map((row, i) => row.reduce((sum, w, j) => sum + w * x[j], params.bias[i]))
  const peak = Math.max(...logits)
  const exp = logits.map(v => Math.exp(v - peak))
  const sum = exp.reduce((a, b) => a + b, 0)
  const scores = { surprised: 0 } as Scores
  params.labels.forEach((label, i) => { scores[label as EmotionKey] = exp[i] / sum })
  return { scores, label: params.labels[logits.indexOf(peak)] as EmotionKey }
}

export function analyseSpeech(samples: Float32Array) {
  const frame = speechFeatures(samples)
  if (!frame) return
  return { ...predict(frame.features, model.voice), ...frame }
}

// Node = [feature, threshold, yes, no] or [leaf]. XGBoost compares float32 values.
function margins(input: Float32Array, forest: number[][][], classes: number) {
  const totals = new Float64Array(classes)
  for (let i = 0; i < forest.length; i++) {
    const tree = forest[i]
    let node = tree[0]
    while (node.length > 1) node = tree[input[node[0]] < Math.fround(node[1]) ? node[2] : node[3]]
    totals[i % classes] += node[0]
  }
  return totals
}

function probabilities(input: Float32Array, forest: number[][][], classes: number) {
  const logits = margins(input, forest, classes)
  const peak = Math.max(...logits)
  const exp = logits.map(v => Math.exp(v - peak))
  const sum = exp.reduce((a, b) => a + b, 0)
  return exp.map(value => value / sum)
}

function jointPrediction(features: number[]) {
  const input = Float32Array.from(features)
  const joint = probabilities(input, trees.joint, trees.labels.length)
  const { scores } = predict(features, model.joint)
  const labels = trees.labels as EmotionKey[]
  labels.forEach((key, i) => { scores[key] = 0.45 * scores[key] + 0.55 * joint[i] })
  // Conditional redistribution conserves group mass and leaves other classes alone.
  const group = trees.specialist as EmotionKey[]
  const detail = probabilities(input, trees.detail, group.length)
  const mass = group.reduce((total, key) => total + scores[key], 0)
  const trust = Math.min(0.7, Math.max(...detail) - Math.min(...detail))
  group.forEach((key, i) => { scores[key] += trust * (mass * detail[i] - scores[key]) })
  return scores
}

function margin(scores: Scores) {
  const [best, second] = Object.values(scores).sort((a,b) => b - a)
  return best - second
}

export function fuseSpeech(visual: Scores, motion: number[] | undefined, speech: SpeechEstimate) {
  const features = motion && [...speech.features, ...motion]
  let prediction = speech.scores
  if (features) prediction = speech.speaking ? jointPrediction(features) : predict(features, model.joint).scores
  // Use separation of the two leading classes as a reliability proxy. Avoid
  // suppressing a stable visual signal on ambiguous or very short speech.
  const competing = Math.max(visual.sad, visual.fearful, visual.happy, visual.disgusted, visual.angry)
  const visualEvidence = Math.max(margin(visual) * (1 - visual.neutral), competing)
  const reliability = 0.72 + 0.35 * margin(prediction) + 0.2 * margin(speech.scores) - 0.5 * visualEvidence
  const weight = Math.min(motion ? 0.9 : 0.55, reliability) * Math.min(1, speech.voiced / 12)
    * (1 - competing * prediction.neutral)
  const result = { ...visual }
  for (const key of Object.keys(result) as EmotionKey[]) {
    result[key] += weight * (prediction[key] - result[key])
  }
  if (speech.speaking && motion) {
    // Neutral dominates the visual prior during speech. Discount this shared
    // default only when a competing class also has support.
    result.neutral *= 0.5 + 0.5 * result.neutral
    const total = Object.values(result).reduce((a,b) => a+b, 0)
    for (const key of Object.keys(result) as EmotionKey[]) result[key] /= total
  }
  return result
}

export type SpeechEstimate = NonNullable<ReturnType<typeof analyseSpeech>>
