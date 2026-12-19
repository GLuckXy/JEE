<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { moduleRequest, showError } from '../api'
import type { Page } from '../types'
import PrivateAudio from '../components/PrivateAudio.vue'
import SessionTrend from '../modules/formal/SessionTrend.vue'
import { quoteRange } from '../modules/formal/sessionReview'
import PortraitReview from '../modules/formal/PortraitReview.vue'
import type { ExpressionReview } from '../modules/formal/portrait'
import SegmentedControl from '../components/SegmentedControl.vue'

type History = { sessionId: string; mode: string; endedAt: number; status: string }
type Score = {
  totalScore: number
  source: string
  coveredPoints: string
  missingPoints: string
  suggestions: string
  expressionReview?: ExpressionReview
}
type Pause = { startMs: number; endMs: number }
type Rhythm = {
  available: boolean
  questionToSpeechMs: number
  recordingMs: number
  effectiveSpeechMs: number
  silenceMs: number
  longPauses: Pause[]
  timings?: Pause[]
  fillerCount: number
  score: number
  suggestion: string
}
type Answer = {
  id: string
  sourceId: string
  categoryId: number | null
  topic: string | null
  stage: string
  followUp: boolean
  position: number
  round: number
  question: string
  referencePoints: string[]
  text: string | null
  audioId: string | null
  effectiveMs: number
  timedOut: boolean
  status: string
  rhythm: Rhythm | null
  evaluation: Score | null
}
type Link = { id: string; targetSessionId: string }
type Mark = { group: number; criterion: { id: string; dimension: string; label: string }; finding: { verdict: string; turnId: string; quote: string; reason: string } }
type Edition = { revision: number; version: string; recordedAt: number; marks: Mark[]; scores: { total: number; dimensions: Record<string,number> } | null; problem: string | null }
const verdicts: Record<string,string> = { met: '达到', partial: '部分达到', missing: '遗漏', wrong: '错误', pending: '待核实' }
type Report = History & {
  rule?: { weights: Record<string, number> }
  editions: Edition[]
  endReason: string
  effectiveMs: number
  questionCount: number
  failureReason: string | null
  answers: Answer[]
  retrainLinks: Link[]
  summary: {
    totalScore: number | null
    dimensionScores: Record<string, number>
    summary: string
    weaknessTags: string
    suggestions: string
    answeredCount: number
  } | null
}

const route = useRoute()
const router = useRouter()
const id = typeof route.params.id === 'string' ? route.params.id : ''
const rows = ref<History[]>([])
const report = ref<Report>()
const players = new Map<string,InstanceType<typeof PortraitReview>>()
const published = computed(()=>report.value?.editions?.find(e=>e.scores)?.marks ?? [])
function jump(id:string) {
  const card = document.getElementById('review-'+id)
  card?.focus({preventScroll:true})
  card?.scrollIntoView({block:'start'})
}
function locate(mark:Mark) {
  const answer = report.value?.answers.find(a=>a.sourceId === mark.finding.turnId && a.position === mark.group)
  if (!answer?.audioId || !mark.finding.quote || !answer.text?.includes(mark.finding.quote)) return
  return {answer,range:quoteRange(answer,mark.finding.quote)}
}
function replay(mark:Mark) {
  const target = locate(mark)
  if (!target) return
  players.forEach(player=>player.stop())
  jump(target.answer.id)
  players.get(target.answer.id)?.listen(mark.finding.quote,target.range)
}
const page = ref(1)
const total = ref(0)
const mode = ref('')
const busy = ref(false)
const retraining = ref('')
const failure = ref('')

const modes: Record<string, string> = { NORMAL: '普通训练', SPECIAL: '专项训练', FORMAL: '正式模拟', DEEP_DIVE: '项目深挖' }
const modeOptions = [
  { value: '', label: '全部类型' },
  ...Object.entries(modes).map(([value, label]) => ({ value, label })),
]
const ends: Record<string, string> = {
  COMPLETED: '正常完成',
  TIME_LIMIT: '时间用完',
  EARLY_EXIT: '提前结束',
  INTERRUPTED: '技术中断',
}
const labels: Record<string, string> = {
  completeness: '完整性',
  accuracy: '准确性', technical: '技术准确性', analysis: '分析与解决问题', practice: '项目实践', fit: '岗位匹配',
  structure: '结构',
  relevance: '相关性',
  expression: '表达',
}
const states: Record<string, string> = {
  COMPLETED: '报告已生成',
  FAILED: '可重试', REVIEW: '待核实',
  PENDING: '等待生成',
}
const stages: Record<string, string> = {
  INTRODUCTION: '自我介绍',
  PROJECT: '项目深挖',
  TECHNICAL: '技术问答',
}

const path = `/reports/sessions/${encodeURIComponent(id)}`
const dimensions = computed(() => Object.entries(report.value?.summary?.dimensionScores ?? {}))
const expressionWeight = computed(() => {
  const weights = report.value?.rule?.weights
  if (!weights) return null
  const sum = Object.values(weights).reduce((a,b) => a + b, 0)
  return sum > 0 ? Number(((weights.expression ?? 0) * 100 / sum).toFixed(2)) : null
})
const lowestDimension = computed(
  () =>
    dimensions.value.reduce<[string, number] | undefined>(
      (lowest, entry) => (!lowest || entry[1] < lowest[1] ? entry : lowest),
      undefined,
    )?.[0],
)

function formatDuration(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000)
  return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒'
}

function formatClock(milliseconds: number) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000)
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function formatDateTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let remainingChecks = 100

function rhythmTime(milliseconds: number) {
  if (milliseconds < 0) return '未检测到有效表达'
  return `${(milliseconds / 1000).toFixed(1)} 秒`
}

function rhythmPause(pause: Pause) {
  return `第 ${(pause.startMs / 1000).toFixed(1)} 秒至第 ${(pause.endMs / 1000).toFixed(1)} 秒`
}

async function loadHistory() {
  busy.value = true
  failure.value = ''
  try {
    const value = await moduleRequest<Page<History>>('GET', '/reports/history', undefined, {
      params: { mode: mode.value || undefined, page: page.value, size: 12 },
    })
    rows.value = value.records
    total.value = value.total
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '历史加载失败'
  } finally {
    busy.value = false
  }
}

async function loadReport(generate = false, quiet = false, regrade = false) {
  if (timer) clearTimeout(timer)
  if (!quiet) busy.value = true
  failure.value = ''
  try {
    report.value = await moduleRequest<Report>(
      generate ? 'POST' : 'GET',
      path + (regrade ? '/regrade' : generate ? '/generate' : ''),
      undefined,
      { timeout: generate ? 240000 : 30000 },
    )
    if (!disposed && report.value.status === 'PENDING' && remainingChecks-- > 0) {
      timer = setTimeout(() => void loadReport(false, true), 1500)
    }
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '报告加载失败'
  } finally {
    if (!quiet) busy.value = false
  }
}

async function retrain(answerId: string) {
  retraining.value = answerId
  try {
    const link = await moduleRequest<Link>('POST', `${path}/retrain`, { answerId })
    await router.push(`/practice/${link.targetSessionId}`)
  } catch (error) {
    showError(error)
  } finally {
    retraining.value = ''
  }
}

onMounted(() => (id ? void loadReport() : void loadHistory()))
onBeforeUnmount(() => {
  disposed = true
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <main class="page-shell report-page">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <template v-if="id">
            <RouterLink to="/reports">报告与历史</RouterLink>
            <span class="sep" aria-hidden="true">/</span>
            <span class="current mono">{{ report ? formatDateTime(report.endedAt) : '本场报告' }}</span>
          </template>
          <template v-else>
            <span>复盘</span>
            <span class="sep" aria-hidden="true">/</span>
            <span class="current">报告与历史</span>
          </template>
        </nav>

        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>{{ id ? '回看这一场。' : '报告与训练历史' }}</h1>
            </div>
            <p class="page-head__sub">按当时的题目和作答生成反馈。之后的题库调整不会改变已有报告。</p>
          </div>
          <div v-if="id" class="page-head__actions">
            <el-button :tag="RouterLink" to="/reports">所有训练记录</el-button>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <el-alert v-if="failure" type="error" :title="failure" :closable="false">
        <el-button text @click="id ? loadReport() : loadHistory()">重试读取</el-button>
      </el-alert>

      <section v-if="!id" class="surface report-history" v-loading="busy">
        <div class="report-history__header">
          <h2>已结束的会话</h2>
          <SegmentedControl
            v-model="mode"
            :options="modeOptions"
            label="训练类型"
            @update:model-value="page = 1; loadHistory()"
          />
        </div>

        <el-empty v-if="!busy && !failure && !rows.length" description="还没有结束的训练">
          <RouterLink to="/training" class="inline-link">去普通训练 →</RouterLink>
        </el-empty>

        <div v-else class="report-history__list">
          <RouterLink
            v-for="item in rows"
            :key="item.sessionId"
            class="report-history__row"
            :to="'/reports/' + item.sessionId"
          >
            <span
              class="status-pill"
              :class="item.mode === 'SPECIAL' ? 'neutral no-dot' : 'brand'"
            >
              {{ modes[item.mode] }}
            </span>
            <time class="report-history__date mono" :datetime="new Date(item.endedAt).toJSON() ?? undefined">
              {{ formatDateTime(item.endedAt) }}
            </time>
            <span class="report-history__status">
              <span
                class="status-pill"
                :class="{ confirmed: item.status === 'COMPLETED', failed: item.status === 'FAILED' }"
              >{{ states[item.status] }}</span>{{ ' ' }}<span aria-hidden="true">→</span>
            </span>
          </RouterLink>
        </div>

        <div v-if="total > 0" class="report-history__footer">
          <span class="mono fine-print">
            共 {{ total }} 场 · 第 {{ page }} / {{ Math.max(1, Math.ceil(total / 12)) }} 页
          </span>
          <el-pagination
            v-if="total > 12"
            v-model:current-page="page"
            background
            :page-size="12"
            :total="total"
            layout="prev, pager, next"
            @current-change="loadHistory"
          />
        </div>
      </section>

      <template v-else-if="report">
        <section class="surface report-overview" v-loading="busy">
          <template v-if="report.summary">
            <div class="report-overview__hero">
              <div class="report-overview__score-col">
                <span class="report-overview__kicker">整场概况 · 总分</span>
                <strong v-if="report.summary.totalScore != null" class="report-score num">
                  {{ report.summary.totalScore }}<span>分</span>
                </strong>
                <p class="mono fine-print">
                  有效作答 {{ report.summary.answeredCount }} / {{ report.questionCount }} 题 · 用时 {{ formatClock(report.effectiveMs) }}
                </p>
              </div>

              <div class="report-overview__summary-col">
                <div class="report-context">
                  <span class="status-pill brand">{{ modes[report.mode] }} · {{ ends[report.endReason] }}</span>
                </div>
                <p class="report-overview__text">{{ report.summary.summary }}</p>
              </div>
            </div>

            <div v-if="report.editions?.length" class="report-suggestions">
              <h3>正式评分 V0.2 · 原报告与复核</h3>
              <p>技术 30% · 分析 25% · 实践 20% · 表达 15% · 岗位匹配 10%。题组达成率仅用于复盘。</p>
              <details v-for="edition in report.editions" :key="edition.revision">
                <summary>第 {{ edition.revision }} 版 · {{ formatDateTime(edition.recordedAt) }} · {{ edition.scores ? edition.scores.total + ' 分' : '待核实' }}</summary>
                <p v-if="edition.problem">{{ edition.problem }}</p>
                <p v-if="edition.scores"><span v-for="(value,key) in edition.scores.dimensions" :key="key">{{ labels[key] }} {{ value }}　</span></p>
                <template v-for="n in 5" :key="n">
                  <h4>第 {{ n }} 组 · {{ report.answers.find(a => a.position === n)?.question || '未提问' }}</h4>
                  <p v-for="mark in edition.marks.filter(m => m.group === n)" :key="mark.criterion.id">
                    <strong>{{ verdicts[mark.finding.verdict] }} · {{ labels[mark.criterion.dimension] }}</strong>
                    {{ mark.criterion.label }}。{{ mark.finding.reason }}
                    <q v-if="mark.finding.quote">{{ mark.finding.quote }}</q>
                    <el-button v-if="locate(mark)" link type="primary" @click="replay(mark)">
                      {{ locate(mark)?.range ? '回听评分原句' : '回听整题（无唯一时间）' }}
                    </el-button>
                  </p>
                </template>
              </details>
              <p v-if="report.editions[report.editions.length - 1].problem?.includes('人工')" role="status">需要人工核对原话，请查看最近一次复核记录。</p>
              <el-button v-else-if="report.status === 'COMPLETED'" :loading="busy" @click="loadReport(true,false,true)">独立重评并保留原版</el-button>
              <el-button v-else-if="report.status === 'REVIEW'" :loading="busy" @click="loadReport(true)">重试待核实项</el-button>
            </div>
            <p v-else-if="report.mode === 'FORMAL'" class="muted">历史报告 · 原版评分</p>
            <div v-if="dimensions.length" class="report-dimensions-section">
              <h3>五维评分</h3>
              <p v-if="report.mode === 'FORMAL' && expressionWeight != null" class="fine-print">
                本场表达权重 {{ expressionWeight }}%，摄像头画面不参与评分。
              </p>
              <ul class="report-dimensions" aria-label="五维评分">
                <li
                  v-for="([key, score], index) in dimensions"
                  :key="key"
                  class="report-dimension"
                  :class="{ 'is-lowest': key === lowestDimension }"
                >
                  <span class="report-dimension__label">
                    {{ labels[key] ?? key }}
                    <small v-if="key === lowestDimension" class="status-pill no-dot">优先加强</small>
                  </span>
                  <div
                    class="report-dimension__track"
                    role="progressbar"
                    :aria-label="labels[key] ?? key"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    :aria-valuenow="score"
                  >
                    <span
                      class="report-dimension__bar"
                      :style="{ '--dimension-score': score + '%', '--dimension-delay': index * 60 + 'ms' }"
                    />
                  </div>
                  <strong class="report-dimension__score mono">{{ score }}</strong>
                </li>
              </ul>
            </div>

            <div v-if="report.summary.suggestions" class="report-suggestions">
              <span class="report-suggestions__kicker">改进建议</span>
              <p>{{ report.summary.suggestions }}</p>
            </div>
          </template>

          <template v-else>
            <div class="report-context">
              <span class="status-pill brand">{{ modes[report.mode] }} · {{ ends[report.endReason] }}</span>
            </div>
            <h2>整场概况</h2>
            <p role="status" class="muted">{{ report.failureReason || '报告正在生成，作答已保存。' }}</p>
            <el-button type="primary" :loading="busy" @click="loadReport(true)">
              {{ report.status === 'FAILED' ? '重试生成' : '生成报告' }}
            </el-button>
          </template>
        </section>

        <SessionTrend v-if="report.mode === 'FORMAL' && report.summary" :answers="report.answers" :marks="published" @jump="jump" />
        <section v-if="report.answers.length" class="report-answers">
          <h2>逐题回顾</h2>
          <article v-for="answer in report.answers" :key="answer.id" :id="'review-'+answer.id" tabindex="-1" style="scroll-margin-top:90px" class="surface report-answer">
            <div class="report-answer__top">
              <span class="report-answer__context mono">
                {{ answer.topic || stages[answer.stage] }} {{ answer.followUp ? '· 追问' : '' }}
                {{ !['FORMAL','DEEP_DIVE'].includes(report.mode) && answer.round ? '· 第 ' + answer.round + ' 轮' : '' }}
              </span>
              <div class="report-answer__badges">
                <strong v-if="answer.evaluation" class="mono report-answer__score">{{ answer.evaluation.totalScore }}{{ answer.evaluation.source === 'FORMAL_02' ? '%' : ' 分' }}</strong>
                <span
                  v-if="answer.evaluation"
                  class="status-pill"
                  :class="answer.evaluation.source === 'AI' ? 'good' : 'neutral'"
                >
                  {{ answer.evaluation.source === 'FORMAL_02' ? '题组达成率' : answer.evaluation.source === 'AI' ? 'AI 评价' : '规则评价' }}
                </span>
              </div>
            </div>

            <h3>{{ answer.question }}</h3>

            <p class="surface-sunken report-answer__text">
              {{ answer.text || (answer.status === 'AUDIO_ONLY' ? '仅保留录音，未计分' : '未作答，未计分') }}
            </p>

            <div class="report-answer__details mono">
              <span>用时 {{ formatDuration(answer.effectiveMs) }}{{ answer.timedOut ? ' · 已超时' : '' }}</span>
              <span v-if="answer.evaluation?.missingPoints" class="is-warn">待改进 · {{ answer.evaluation.missingPoints }}</span>
            </div>

            <div v-if="published.some(m => m.finding.turnId === answer.sourceId && m.finding.quote)" class="report-suggestions">
              <strong>本次作答的评分依据</strong>
              <p v-for="m in published.filter(m => m.finding.turnId === answer.sourceId && m.finding.quote)" :key="m.criterion.id">
                {{ m.criterion.label }} · {{ verdicts[m.finding.verdict] }}　<q>{{ m.finding.quote }}</q>
                <el-button v-if="locate(m)" link type="primary" @click="replay(m)">{{ locate(m)?.range ? '回听评分原句' : '回听整题' }}</el-button>
              </p>
            </div>
            <PortraitReview v-if="answer.audioId && report.mode === 'FORMAL'"
              :ref="el => { if (el) players.set(answer.id, el as InstanceType<typeof PortraitReview>); else players.delete(answer.id) }"
              :key="report.sessionId + answer.id" :recording-ms="answer.rhythm?.recordingMs"
              :session-id="report.sessionId" :source-id="answer.sourceId || answer.audioId"
              :audio-path="path + '/audio/' + answer.audioId" :pauses="answer.rhythm?.longPauses ?? []"
              :criteria="published.filter(m => m.group === answer.position && m.criterion.dimension === 'expression')"
              :pace="answer.rhythm?.available ? answer.rhythm.score : undefined" :follow-up="answer.followUp"
              :expression="answer.evaluation?.expressionReview" />
            <PrivateAudio
              v-else-if="answer.audioId"
              :path="['FORMAL','DEEP_DIVE'].includes(report.mode) ? path + '/audio/' + answer.audioId : '/voice/audio/' + answer.audioId"
            />

            <section v-if="['FORMAL','DEEP_DIVE'].includes(report.mode) && answer.rhythm?.available" class="rhythm-card" aria-label="答题节奏分析">
              <p class="rhythm-card__title num"><strong>作答节奏：{{ answer.rhythm.score }} 分</strong></p>
              <ul class="rhythm-card__list num">
                <li>从展示题目到开始表达：{{ rhythmTime(answer.rhythm.questionToSpeechMs) }}</li>
                <li>有效表达：{{ rhythmTime(answer.rhythm.effectiveSpeechMs) }} / {{ rhythmTime(answer.rhythm.recordingMs) }}</li>
                <li v-if="answer.rhythm.longPauses.length">长停顿：{{ answer.rhythm.longPauses.map(rhythmPause).join('；') }}</li>
                <li>填充词：{{ answer.rhythm.fillerCount }} 次</li>
              </ul>
              <p class="muted">{{ answer.rhythm.suggestion }}</p>
              <p class="fine-print">节奏数据依据录音音量活动和转写文本估算，不推断语调、情绪或心理状态。</p>
            </section>

            <template v-if="answer.evaluation">
              <p class="report-answer__suggestion">{{ answer.evaluation.suggestions }}</p>
              <details v-if="answer.referencePoints.length" class="report-ref-points">
                <summary>参考要点</summary>
                <ul>
                  <li v-for="point in answer.referencePoints" :key="point">{{ point }}</li>
                </ul>
              </details>
              <el-button
                v-if="answer.categoryId"
                :loading="retraining === answer.id"
                :disabled="!!retraining"
                @click="retrain(answer.id)"
              >
                练习同类题（仅一题时重答原题） →
              </el-button>
            </template>
          </article>
        </section>

        <section v-if="report.retrainLinks.length" class="surface report-retrain">
          <h2>从本报告开始的复练</h2>
          <RouterLink
            v-for="(link, index) in report.retrainLinks"
            :key="link.id"
            :to="'/practice/' + link.targetSessionId"
            class="report-history__row num"
          >
            打开复练 {{ report.retrainLinks.length - index }} →
          </RouterLink>
        </section>
      </template>

      <el-skeleton v-else-if="busy" animated :rows="5" />
    </div>
  </main>
</template>
