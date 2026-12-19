<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Mark } from './sessionReview'
import AnswerFlow from './AnswerFlow.vue'
import PrivateAudio from '../../components/PrivateAudio.vue'
import { useAuth } from '../../stores/auth'
import { highlights, readReview, reviewKey, writeReview, type ExpressionReview, type Interval, type Review } from './portrait'

const props = defineProps<{
  sessionId: string
  sourceId: string
  audioPath: string
  pauses: Interval[]
  recordingMs?: number
  expression?: ExpressionReview
  criteria?: Mark[]
  pace?: number
  followUp?: boolean
}>()
const key = reviewKey(useAuth().user?.id ?? '', props.sessionId, props.sourceId)
const review = ref<Review>(readReview(key))
const portrait = computed(() => review.value.portrait)
const clips = computed(() => highlights(portrait.value?.changes ?? [], props.pauses))
const audio = ref<InstanceType<typeof PrivateAudio>>()
const chart = ref<InstanceType<typeof AnswerFlow>>()
const selected = ref('')
function listen(quote: string, range?: Interval) {
  selected.value = quote
  const start = range ? Math.max(0,range.startMs-300) : 0
  chart.value?.locate(start)
  void audio.value?.playRange(start, range ? range.endMs+300 : Infinity)
}
defineExpose({ listen, stop: () => audio.value?.stop() })
const questions = { confidence: '回答把握', composure: '从容程度' }
const error = ref(false)

function rate(field: keyof typeof questions, value: number) {
  review.value[field] = review.value[field] === value ? undefined : value
  error.value = !writeReview(key, review.value)
}
function clear() {
  review.value = {}
  try { sessionStorage.removeItem(key); error.value = false } catch { error.value = true }
}
function clock(ms: number) {
  const ticks = Math.round(ms / 100)
  return String(Math.floor(ticks / 600)).padStart(2, '0') + ':' + ((ticks % 600) / 10).toFixed(1).padStart(4, '0')
}
function play(segment: Interval) {
  void audio.value?.playRange(segment.startMs - 5000, segment.endMs + 5000)
}
</script>

<template>
  <p v-if="selected" class="fine-print" role="status">评分原话「{{ selected }}」</p>
  <PrivateAudio ref="audio" @progress="chart?.locate($event)" :path="audioPath" />
  <section class="portrait-review" aria-label="人像与表达复盘">
    <div class="review-line">
      <strong>人像与表达复盘</strong>
      <span v-if="expression && expression.maximum > 0" class="num">表达得分 {{ Number(expression.contribution.toFixed(2)) }} / {{ Number(expression.maximum.toFixed(2)) }}</span>
    </div>
    <template v-if="expression?.parts?.length && expression.maximum > 0">
      <div class="parts">
        <div v-for="part in expression.parts" :key="part.name">
          <span>{{ part.name }}</span>
          <strong>{{ +part.score.toFixed(2) }} / {{ +part.maximum.toFixed(2) }}</strong>
          <small v-if="part.fallback">沿用文本表达分</small>
        </div>
      </div>
      <p class="fine-print">分项按各自上限计分，独立证据仅在对应分项内调整。缺少独立测量时沿用文本表达分。</p>
    </template>
    <template v-if="!expression && criteria?.length">
      <div class="parts">
        <div v-for="mark in criteria" :key="mark.criterion.id">
          <span>{{ mark.criterion.id === 'expression1' ? '表达清晰度' : '表达连贯性' }} · 题组</span>
          <strong>{{ mark.finding.verdict === 'met' ? '达到' : mark.finding.verdict === 'partial' ? '部分达到' : '未达到' }}</strong>
          <small>{{ mark.finding.reason }}</small>
        </div>
        <div><span>语音节奏</span><strong>{{ pace == null ? '暂无数据' : pace + ' / 100' }}</strong></div>
        <div><span>应答与恢复</span>
          <strong>{{ pauses.length ? pauses.length + ' 处长停顿' : followUp ? '追问作答' : '无可核对的中断' }}</strong>
          <small>{{ pauses.length ? '回听停顿后第一句话，检查是否接回原问题。' : '检查是否直接回应问题，再补充依据。' }}</small>
        </div>
      </div>
      <p class="fine-print">主答和追问共享题组表达判定。语音节奏与恢复提示供练习使用，均不额外计分。</p>
    </template>
    <AnswerFlow v-if="review.flow" ref="chart" @listen="play({startMs:$event,endMs:$event})" :flow="review.flow" :pauses="pauses" :recording-ms="recordingMs" />
    <p v-if="!portrait" class="fine-print">当前标签页没有本题的人像记录。</p>
    <p v-else-if="portrait.state === 'unavailable'" class="fine-print">本题未能加载本地分析模型，语音评分不受影响。</p>
    <p v-else-if="portrait.state !== 'ok'" class="fine-print">有效画面不足，无法比较本题的面部动作。复练时可先在设置页完成校准。</p>
    <p v-else>
      {{ portrait.changes.length ? '相较本场校准画面，检测到 ' + portrait.changes.length + ' 段面部动作变化。' : '与本场校准画面相比，未观察到持续的明显动作变化。' }}
      <span class="fine-print">有效采样 {{ portrait.valid }} / {{ portrait.sampled }}</span>
    </p>
    <div v-for="clip in clips" :key="clip.startMs" class="review-line">
      <span><span class="mono">{{ clock(clip.startMs) }}–{{ clock(clip.endMs) }}</span>
        {{ [...clip.labels, ...(clip.pause ? ['语音停顿'] : [])].join('、') }}</span>
      <el-button link type="primary" @click="play(clip)">回听前后 5 秒</el-button>
    </div>
    <p v-if="expression?.evidence.length" class="fine-print">
      结合录音和转写，表达实际调整 {{ expression.adjustment > 0 ? '+' : '' }}{{ Number(expression.adjustment.toFixed(2)) }} 分，已计入本题得分。
    </p>
    <div v-for="item in expression?.evidence" :key="item.kind">
      <strong>{{ item.kind === 'judgment' ? '判断与依据' : '中断后恢复' }} {{ item.points > 0 ? '+' : '' }}{{ item.points }}{{ expression?.parts ? "（建议调整，受分项上限限制）" : "" }}</strong>
      <p>“{{ item.quote }}”　{{ item.reason }}
        <el-button link type="primary" @click="listen(item.quote,item)">{{ clock(item.startMs) }} 回听依据</el-button>
      </p>
    </div>
    <div class="ratings">
      <div v-for="(title, field) in questions" :key="field" role="group" :aria-label="title + '自评'">
        <span>{{ title }}自评</span>
        <button v-for="value in 5" :key="value" type="button" :aria-pressed="review[field] === value"
          :aria-label="title + ' ' + value + ' 级'" @click="rate(field, value)">{{ value }}</button>
      </div>
    </div>
    <div class="review-line">
      <span class="fine-print">自评可选，1 最低，5 最高。人像和自评只留在本标签页，不计分。</span>
      <el-button v-if="portrait || review.confidence || review.composure" link @click="clear">清除本题本地记录</el-button>
    </div>
    <p v-if="error" role="alert">浏览器无法更新本地记录。</p>
  </section>
</template>

<style scoped>
.parts { display:grid; grid-template-columns: repeat(auto-fit,minmax(126px,1fr)); gap:8px; }
.parts div { display:grid; align-content:start; gap:4px; padding:10px; border-radius:8px; background:var(--surface); }
.parts strong { color:var(--brand-text); }
.parts small { color:var(--ink-2); }
.portrait-review { display: grid; grid-template-columns:minmax(0,1fr); gap: 10px; padding: 16px; background: var(--bg-soft); border-radius: var(--r-md); font-size: var(--fs-small); }
.review-line, .ratings, .ratings div { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.review-line { justify-content: space-between; }
.review-line .num { color: var(--brand-text); font-weight: 600; }
.ratings { gap: 14px 28px; border-top: 1px solid var(--line-strong); padding-top: 12px; }
.ratings button { color: var(--ink-2); background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--r-sm); width: 30px; height: 30px; cursor: pointer; }
.ratings button:hover { border-color: var(--brand); }
.ratings button[aria-pressed=true] { color: white; background: var(--brand); border-color: var(--brand); }
</style>
