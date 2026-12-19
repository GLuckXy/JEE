import type { Interval, ExpressionReview } from './portrait'

export type Mark = { group: number; criterion: { id: string; dimension: string; label: string }; finding: { verdict: string; turnId: string; quote: string; reason: string } }
export type ReviewAnswer = {
  id: string; sourceId: string; position: number; followUp: boolean; text: string | null; audioId: string | null
  rhythm: { recordingMs: number; effectiveSpeechMs: number; timings?: Interval[]; score: number; available: boolean; longPauses: Interval[]; fillerCount: number } | null
  evaluation: { totalScore: number; expressionReview?: ExpressionReview } | null
}

// Quotes are verbatim. Never guess when the same words occur more than once.
export function quoteRange(answer: ReviewAnswer, quote: string): Interval | undefined {
  const text = answer.text, rhythm = answer.rhythm, times = rhythm?.timings
  if (!text || !quote?.trim() || !rhythm?.available || !times?.length) return
  const start = text.indexOf(quote)
  if (start < 0 || start !== text.lastIndexOf(quote)) return
  const lines = text.split(/\r?\n/)
  if (times.length !== lines.length || !Number.isFinite(rhythm.recordingMs)) return
  let previous = 0
  for (const t of times) {
    if (!Number.isInteger(t.startMs) || !Number.isInteger(t.endMs) || t.startMs < previous ||
      t.endMs <= t.startMs || t.endMs > rhythm.recordingMs) return
    previous = t.endMs
  }
  const first = text.slice(0,start).split('\n').length - 1
  const last = first + quote.split('\n').length - 1
  return { startMs: times[first].startMs, endMs: times[last].endMs }
}

export function sessionRows(answers: ReviewAnswer[], marks: Mark[]) {
  return answers.map((a,index) => {
    const r = a.rhythm
    const rhythm = r?.available && r.effectiveSpeechMs > 0 && r.recordingMs >= r.effectiveSpeechMs ? r : null
    const expression = a.evaluation?.expressionReview
    const criteria = marks.filter(m => !a.followUp && m.group === a.position && m.criterion.dimension === 'expression')
    const values = criteria.map(m => ({met:100, partial:50, wrong:0, missing:0} as Record<string,number>)[m.finding.verdict])
    const score = expression && expression.maximum > 0 ? Math.round(100*expression.contribution/expression.maximum)
      : values.length === 2 && values.every(Number.isFinite) ? (values[0]+values[1])/2 : null
    return { id:a.id, index:index+1, group:a.position, followUp:a.followUp, score, rhythm, criteria,
      total:a.evaluation?.totalScore ?? null, share:rhythm ? Math.round(100*rhythm.effectiveSpeechMs/rhythm.recordingMs) : null }
  })
}

export function suggestions(rows: ReturnType<typeof sessionRows>) {
  const tips: {id:string; text:string}[] = []
  const scored = rows.filter(r=>r.score != null)
  const weakest = [...scored].sort((a,b)=>a.score!-b.score!)[0]
  if (weakest && weakest.score! < 100) {
    const gap = weakest.criteria.find(c=>c.finding.verdict !== 'met')
    const advice = gap?.criterion.id === 'expression2' ? '补一个具体例子，再解释它怎样支持结论。' : '先用一句话给出结论，再按原因、行动和结果重述。'
    tips.push({id:weakest.id,text:'第 '+weakest.index+' 条作答的表达达成率为 '+weakest.score+'%。'+advice})
  }
  const timed = rows.filter(r=>r.rhythm)
  const pauses = [...timed].sort((a,b)=>b.rhythm!.longPauses.length-a.rhythm!.longPauses.length)[0]
  if (pauses?.rhythm?.longPauses.length) tips.push({id:pauses.id,text:'第 '+pauses.index+' 条作答有 '+pauses.rhythm.longPauses.length+' 处长停顿。回听最长的一处，用一句过渡语接回原问题。'})
  const fillers = [...timed].sort((a,b)=>b.rhythm!.fillerCount-a.rhythm!.fillerCount)[0]
  if (fillers?.rhythm && fillers.rhythm.fillerCount >= 3) tips.push({id:fillers.id,text:'第 '+fillers.index+' 条作答出现 '+fillers.rhythm.fillerCount+' 次填充词。试着用短暂停顿代替重复的口头语。'})
  const best = [...scored].sort((a,b)=>b.score!-a.score!)[0]
  if (best && best.score! >= 75 && (best !== weakest || best.score === 100))
    tips.push({id:best.id,text:'第 '+best.index+' 条作答的表达达成率为 '+best.score+'%。回听开头，选一句适合下次复用的表述。'})
  if (!tips.length && timed.length) {
    const low = [...timed].sort((a,b)=>a.rhythm!.score-b.rhythm!.score)[0]
    tips.push({id:low.id,text:'第 '+low.index+' 条作答的有效发声占比为 '+low.share+'%。试着用两句话重述要点，对比两次录音的节奏。'})
  }
  return tips.slice(0,3)
}
