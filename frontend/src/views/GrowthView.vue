<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { loadProgress } from '../progress'
import SegmentedControl from '../components/SegmentedControl.vue'

type HistoryRow = {
  sessionId: string
  mode: 'NORMAL' | 'SPECIAL' | 'FORMAL' | string
  endedAt: number
  status: string
}

type AnswerEval = {
  totalScore: number
  missingPoints: string
  coveredPoints: string
  suggestions: string
}

type ReportAnswer = {
  id: string
  questionId: number | null
  dimensions: Record<string, number>
  topic: string | null
  stage: string
  question: string
  effectiveMs: number
  evaluation: AnswerEval | null
}

type ReportDetail = HistoryRow & {
  roleId: number
  answered: number | null
  endReason: string
  effectiveMs: number
  questionCount: number
  answers: ReportAnswer[]
  summary: {
    totalScore: number | null
    dimensionScores: Record<string, number>
    summary: string
    weaknessTags: string
    suggestions: string
    answeredCount: number
  } | null
}

const router = useRouter()
const busy = ref(false)
const failure = ref('')
const range = ref('30')

const rangeOptions = [
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
  { value: 'all', label: '全部' },
] as const

const modeLabels: Record<string, string> = {
  NORMAL: '普通训练',
  SPECIAL: '专项训练',
  FORMAL: '正式模拟', DEEP_DIVE: '项目深挖',
}

const legacyAxes = [
  { key: 'expression', label: '表达', angleDeg: -90 },
  { key: 'completeness', label: '完整性', angleDeg: -18 },
  { key: 'accuracy', label: '准确性', angleDeg: 54 },
  { key: 'relevance', label: '相关性', angleDeg: 126 },
  { key: 'structure', label: '结构', angleDeg: 198 },
] as const

const historyRows = ref<HistoryRow[]>([])
const detailsMap = ref<Record<string, ReportDetail>>({})
function dayKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function shortDate(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

async function loadGrowth() {
  busy.value = true
  failure.value = ''
  try {
    const rows = await loadProgress<ReportDetail>()
    historyRows.value = rows
    detailsMap.value = Object.fromEntries(rows.map(row => [row.sessionId, row]))
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '成长数据读取失败'
  } finally {
    busy.value = false
  }
}

const cutoffMs = computed(() => {
  if (range.value === 'all') return 0
  const days = range.value === '90' ? 90 : 30
  return Date.now() - days * 86400_000
})

const filteredHistory = computed(() =>
  historyRows.value.filter(item => item.endedAt >= cutoffMs.value),
)

const assessed = computed(() =>
  filteredHistory.value
    .map(row => detailsMap.value[row.sessionId])
    .filter((d): d is ReportDetail => Boolean(d && d.summary && d.summary.totalScore != null))
    .sort((a, b) => a.endedAt - b.endedAt),
)

const scoredReports = computed(() => {
  const list = assessed.value
  const latest = list[list.length - 1]
  return list.filter(r => Boolean(r.summary?.dimensionScores?.technical != null) === Boolean(latest?.summary?.dimensionScores?.technical != null))
})
const avgScore = computed(() => {
  if (!scoredReports.value.length) return null
  const sum = scoredReports.value.reduce((acc, r) => acc + (r.summary?.totalScore ?? 0), 0)
  return Number((sum / scoredReports.value.length).toFixed(1))
})

const maxScore = computed(() => {
  if (!scoredReports.value.length) return null
  return Math.max(...scoredReports.value.map(r => r.summary?.totalScore ?? 0))
})

const scoreDelta = computed(() => {
  const list = scoredReports.value
  if (list.length < 2) return null
  const latest = list[list.length - 1].summary?.totalScore ?? 0
  const baseline = list[0].summary?.totalScore ?? 0
  return Number((latest - baseline).toFixed(1))
})

const modeCounts = computed(() => {
  const counts = { NORMAL: 0, SPECIAL: 0, FORMAL: 0, DEEP_DIVE: 0 }
  for (const item of filteredHistory.value) {
    if (item.mode === 'DEEP_DIVE') counts.DEEP_DIVE += 1
    else if (item.mode === 'NORMAL') counts.NORMAL += 1
    else if (item.mode === 'SPECIAL') counts.SPECIAL += 1
    else if (item.mode === 'FORMAL') counts.FORMAL += 1
  }
  return counts
})

const effectiveStats = computed(() => {
  let unknown = 0
  let totalMs = 0
  let answered = 0
  const topics = new Set<string>()
  for (const row of filteredHistory.value) {
    const detail = detailsMap.value[row.sessionId]
    if (detail) {
      if (detail.effectiveMs == null) unknown++
      totalMs += detail.effectiveMs || 0
      answered += detail.answered ?? detail.summary?.answeredCount ?? detail.answers?.length ?? 0
      for (const ans of detail.answers ?? []) {
        if (ans.topic) topics.add(ans.topic)
      }
    }
  }
  const totalMinutes = Math.round(totalMs / 60000)
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  const formatted = unknown && unknown === filteredHistory.value.length ? '未知' : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`
  return { totalMs, totalMinutes, unknown, formatted, answered, topicCount: topics.size }
})

// 聚合每日活跃度（每场已结束的会话计一次）
const activityByDay = computed(() => {
  const map = new Map<string, { count: number; ms: number }>()
  const bump = (ts: number | undefined, ms = 0) => {
    if (!ts || Number.isNaN(ts)) return
    const key = dayKey(ts)
    const prev = map.get(key) ?? { count: 0, ms: 0 }
    prev.count += 1
    prev.ms += Math.max(0, ms)
    map.set(key, prev)
  }

  for (const item of historyRows.value) {
    const detail = detailsMap.value[item.sessionId]
    bump(item.endedAt, detail?.effectiveMs ?? 0)
  }
  return map
})

const streakStats = computed(() => {
  const map = activityByDay.value
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  let current = 0
  for (let offset = 0; offset < 365; offset += 1) {
    const d = new Date(today.getTime() - offset * 86400_000)
    const has = map.has(dayKey(d.getTime()))
    if (has) current += 1
    else if (offset > 0) break
  }

  const sortedDays = [...map.keys()].sort()
  let longest = 0
  let run = 0
  let prevTime = 0
  for (const key of sortedDays) {
    const t = new Date(key + 'T00:00:00').getTime()
    if (prevTime && Math.round((t - prevTime) / 86400_000) === 1) run += 1
    else run = 1
    if (run > longest) longest = run
    prevTime = t
  }

  let weekSessions = 0
  let recent28Ms = 0
  for (let offset = 0; offset < 28; offset += 1) {
    const d = new Date(today.getTime() - offset * 86400_000)
    const entry = map.get(dayKey(d.getTime()))
    if (entry) {
      if (offset < 7) weekSessions += entry.count
      recent28Ms += entry.ms
    }
  }
  const avgDailyMins = Math.round(recent28Ms / 28 / 60000)

  return { current, longest, weekSessions, avgDailyMins }
})

// 复盘得分趋势折线图 (SVG 560x170)
const trendChart = computed(() => {
  const points = scoredReports.value.slice(-8)
  const w = 560
  const h = 152
  const padX = 28
  const padTop = 18
  const padBottom = 24
  const plotW = w - padX * 2
  const plotH = h - padTop - padBottom

  if (!points.length) {
    return { coords: [], linePath: '', areaPath: '', latest: null, latestDelta: null, minIdx: -1, baselineY: padTop + plotH }
  }

  const scores = points.map(p => p.summary?.totalScore ?? 0)
  const minVal = Math.max(0, Math.min(...scores, 50) - 10)
  const maxVal = Math.min(100, Math.max(...scores, 90) + 6)
  const span = Math.max(10, maxVal - minVal)

  const coords = points.map((item, idx) => {
    const score = item.summary?.totalScore ?? 0
    const x = points.length === 1 ? w / 2 : padX + (idx / (points.length - 1)) * plotW
    const y = padTop + plotH - ((score - minVal) / span) * plotH
    return {
      id: item.sessionId,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      score,
      label: shortDate(item.endedAt),
    }
  })

  let minIdx = 0
  coords.forEach((c, i) => {
    if (c.score < coords[minIdx].score) minIdx = i
  })

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ')
  const baselineY = padTop + plotH
  const areaPath = coords.length > 1
    ? `${linePath} L ${coords[coords.length - 1].x} ${baselineY} L ${coords[0].x} ${baselineY} Z`
    : ''

  const latest = coords[coords.length - 1]
  const prev = coords.length > 1 ? coords[coords.length - 2] : null
  const latestDelta = prev ? Number((latest.score - prev.score).toFixed(0)) : null

  return { coords, linePath, areaPath, latest, latestDelta, minIdx, baselineY }
})

// 五维覆盖式雷达图（前一次基准在下层虚线覆盖，本次评估在上层实线覆盖）
const radarChart = computed(() => {
  const cx = 190
  const cy = 118
  const radius = 68
  const list = scoredReports.value
  const latestReport = list.length ? list[list.length - 1] : null
  const prevReport = list.length > 1 ? list[list.length - 2] : null

  const toPoint = (angleDeg: number, ratio: number) => {
    const rad = (angleDeg * Math.PI) / 180
    return {
      x: Number((cx + Math.cos(rad) * radius * ratio).toFixed(1)),
      y: Number((cy + Math.sin(rad) * radius * ratio).toFixed(1)),
    }
  }

  const radarAxes = latestReport?.summary?.dimensionScores?.technical != null ? [
    { key: 'technical', label: '技术', angleDeg: -90 }, { key: 'analysis', label: '分析', angleDeg: -18 },
    { key: 'practice', label: '实践', angleDeg: 54 }, { key: 'expression', label: '表达', angleDeg: 126 },
    { key: 'fit', label: '匹配', angleDeg: 198 },
  ] : legacyAxes
  const rings = [0.34, 0.67, 1].map(level =>
    radarAxes.map(axis => {
      const pt = toPoint(axis.angleDeg, level)
      return `${pt.x},${pt.y}`
    }).join(' '),
  )

  const spokes = radarAxes.map(axis => toPoint(axis.angleDeg, 1))

  const vertices = radarAxes.map((axis) => {
    const currentVal = latestReport?.summary?.dimensionScores?.[axis.key] ?? 0
    const prevVal = prevReport?.summary?.dimensionScores?.[axis.key] ?? 0
    const delta = latestReport ? Math.round(currentVal - prevVal) : 0
    const curPt = toPoint(axis.angleDeg, latestReport ? Math.max(0, Math.min(1, currentVal / 100)) : 0)
    const prevPt = toPoint(axis.angleDeg, latestReport ? Math.max(0, Math.min(1, prevVal / 100)) : 0)
    const labelPt = toPoint(axis.angleDeg, 1.24)
    const anchor = Math.abs(Math.cos((axis.angleDeg * Math.PI) / 180)) < 0.2
      ? 'middle'
      : Math.cos((axis.angleDeg * Math.PI) / 180) > 0
        ? 'start'
        : 'end'

    return {
      ...axis,
      currentVal: Math.round(currentVal),
      prevVal: Math.round(prevVal),
      delta,
      curPt,
      prevPt,
      labelPt,
      anchor,
    }
  })

  let lowestKey: string = radarAxes[4].key
  if (latestReport) {
    lowestKey = vertices.reduce((min, v) => (v.currentVal < min.currentVal ? v : min), vertices[0]).key
  }
  const rank = (a: ReportAnswer) => a.dimensions?.[lowestKey] ?? a.dimensions?.total ?? 101
  const target = latestReport?.answers.filter(a => a.questionId != null && a.dimensions?.total != null)
    .sort((a,b) => rank(a)-rank(b))[0]
  const lowestAxis = vertices.find(v => v.key === lowestKey) ?? vertices[4]

  return {
    cx,
    cy,
    hasData: Boolean(latestReport),
    hasPrev: Boolean(prevReport),
    target: { path: '/practice', query: { dimension: lowestKey, role: latestReport?.roleId,
      question: target?.questionId } },
    rings,
    spokes,
    vertices,
    lowestKey,
    lowestLabel: lowestAxis.label,
    currentPolygon: vertices.map(v => `${v.curPt.x},${v.curPt.y}`).join(' '),
    prevPolygon: vertices.map(v => `${v.prevPt.x},${v.prevPt.y}`).join(' '),
  }
})

// 16 周练习热力日历 (16 列 × 7 行)
const heatmap = computed(() => {
  const weeks = 16
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const dayOfWeek = (today.getDay() + 6) % 7 // 周一=0 .. 周日=6
  const currentWeekMonday = new Date(today.getTime() - dayOfWeek * 86400_000)
  const startMonday = new Date(currentWeekMonday.getTime() - (weeks - 1) * 7 * 86400_000)

  const cells: {
    key: string
    col: number
    row: number
    level: number
    count: number
    isFuture: boolean
  }[] = []
  const monthLabels: { col: number; text: string }[] = []
  let lastMonth = -1
  let activeDays = 0

  for (let col = 0; col < weeks; col += 1) {
    const weekStart = new Date(startMonday.getTime() + col * 7 * 86400_000)
    const m = weekStart.getMonth() + 1
    if (m !== lastMonth && (col === 0 || weekStart.getDate() <= 14)) {
      if (!monthLabels.length || col - monthLabels[monthLabels.length - 1].col >= 3) {
        monthLabels.push({ col, text: `${m}月` })
        lastMonth = m
      }
    }

    for (let row = 0; row < 7; row += 1) {
      const d = new Date(startMonday.getTime() + (col * 7 + row) * 86400_000)
      const isFuture = d.getTime() > today.getTime()
      const key = dayKey(d.getTime())
      const act = isFuture ? undefined : activityByDay.value.get(key)
      const count = act?.count ?? 0
      if (count > 0) activeDays += 1
      const level = count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count === 3 ? 3 : 4
      cells.push({ key, col, row, level, count, isFuture })
    }
  }

  return { weeks, cells, monthLabels, activeDays }
})

// 近期成长轨迹
const trajectoryItems = computed(() => {
  const items: {
    id: string
    title: string
    sub: string
    pill: string
    pillTone: 'good' | 'brand' | 'neutral'
    to: string
    isMilestone?: boolean
  }[] = []

  for (const row of historyRows.value.slice(0, 4)) {
    const detail = detailsMap.value[row.sessionId]
    const score = detail?.summary?.totalScore
    const topicHint = detail?.answers?.find(a => a.topic)?.topic
    const modeName = modeLabels[row.mode] ?? row.mode
    const title = topicHint ? `${modeName} · ${topicHint}` : modeName
    const summaryText = detail?.summary?.summary
      ? detail.summary.summary.slice(0, 36) + (detail.summary.summary.length > 36 ? '…' : '')
      : row.status === 'COMPLETED'
        ? '已完成整场复盘报告生成'
        : '点击查看当场作答与反馈详情'

    items.push({
      id: row.sessionId,
      title,
      sub: `${shortDate(row.endedAt)} · ${summaryText}`,
      pill: score != null ? `${score} 分` : '查看报告',
      pillTone: score != null && score >= 80 ? 'good' : 'brand',
      to: `/reports/${row.sessionId}`,
    })
  }

  if (streakStats.value.longest >= 3 && items.length < 4) {
    items.push({
      id: 'milestone-streak',
      title: `达成连续 ${streakStats.value.longest} 天练习里程碑`,
      sub: '坚持间隔复练与语音作答，稳步巩固表达熟练度',
      pill: '里程碑',
      pillTone: 'neutral',
      to: '/archive',
      isMilestone: true,
    })
  }

  return items.slice(0, 3)
})

onMounted(() => {
  void loadGrowth()
})
</script>

<template>
  <main class="page-shell growth-page">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>复盘</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">成长概览</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>成长概览</h1>
            </div>
            <p class="page-head__sub">仅对你本人可见。追踪练习频率、五维能力演化与近期复盘得分趋势。</p>
          </div>
          <div class="page-head__actions">
            <SegmentedControl v-model="range" :options="rangeOptions" label="统计时间范围" />
            <el-button type="primary" @click="router.push('/training')">开始一次训练</el-button>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body" v-loading="busy">
      <el-alert v-if="failure" type="error" :title="failure" :closable="false">
        <el-button text @click="loadGrowth">重试读取</el-button>
      </el-alert>

      <!-- 4 等高核心指标卡 -->
      <section class="growth-kpis" aria-label="核心成长指标">
        <article class="surface growth-kpi-card">
          <span class="growth-kpi__label">近期平均分</span>
          <div class="growth-kpi__main">
            <strong class="growth-kpi__value num">{{ avgScore != null ? avgScore : '—' }}</strong>
            <span
              v-if="scoreDelta != null"
              class="status-pill"
              :class="scoreDelta >= 0 ? 'good' : ''"
            >
              {{ scoreDelta >= 0 ? '+' + scoreDelta : scoreDelta }}
            </span>
          </div>
          <p class="growth-kpi__foot num">
            {{ maxScore != null ? `同一评分标准 · 最高 ${maxScore} 分` : '完成首场复盘后生成平均分' }}
          </p>
        </article>

        <article class="surface growth-kpi-card">
          <span class="growth-kpi__label">累计复盘场次</span>
          <div class="growth-kpi__main">
            <strong class="growth-kpi__value num">{{ filteredHistory.length }} <small>场</small></strong>
          </div>
          <p class="growth-kpi__foot num">
            普通 {{ modeCounts.NORMAL }} · 专项 {{ modeCounts.SPECIAL }} · 正式 {{ modeCounts.FORMAL }} · 深挖 {{ modeCounts.DEEP_DIVE }}
          </p>
        </article>

        <article class="surface growth-kpi-card">
          <span class="growth-kpi__label">连续练习打卡</span>
          <div class="growth-kpi__main">
            <strong class="growth-kpi__value is-brand num">{{ streakStats.current }} <small>天</small></strong>
          </div>
          <p class="growth-kpi__foot num">
            历史最长 {{ streakStats.longest }} 天 · 本周 {{ streakStats.weekSessions }} 次
          </p>
        </article>

        <article class="surface growth-kpi-card">
          <span class="growth-kpi__label">累计有效作答</span>
          <div class="growth-kpi__main">
            <strong class="growth-kpi__value num">{{ effectiveStats.formatted }}</strong>
          </div>
          <p class="growth-kpi__foot num">
            <span v-if="effectiveStats.unknown">{{ effectiveStats.unknown }} 场时长未知 · </span>已完成 {{ effectiveStats.answered }} 题 · 覆盖 {{ effectiveStats.topicCount }} 知识点
          </p>
        </article>
      </section>

      <!-- 得分趋势折线图 + 五维覆盖式雷达图 -->
      <section class="growth-analytics">
        <article class="surface growth-card">
          <header class="growth-card__head">
            <h2>复盘得分趋势</h2>
            <span v-if="trendChart.latest" class="status-pill brand num">
              最新 {{ trendChart.latest.score }} 分{{ trendChart.latestDelta != null ? ` · ${trendChart.latestDelta >= 0 ? '+' : ''}${trendChart.latestDelta}` : '' }}
            </span>
            <span v-else class="status-pill neutral">待生成首场得分</span>
          </header>

          <div v-if="trendChart.coords.length" class="trend-chart-wrap">
            <svg
              class="trend-svg"
              viewBox="0 0 560 156"
              role="img"
              aria-label="近期复盘得分趋势图"
            >
              <line v-for="step in 4" :key="step" x1="28" :x2="532" :y1="18 + (step - 1) * 32" :y2="18 + (step - 1) * 32" class="viz-grid-line" />
              <line x1="28" x2="532" :y1="trendChart.baselineY" :y2="trendChart.baselineY" class="viz-axis-line" />
              <path v-if="trendChart.areaPath" :d="trendChart.areaPath" class="trend-area" />
              <path v-if="trendChart.coords.length > 1" :d="trendChart.linePath" class="trend-line" />
              <g v-for="(pt, idx) in trendChart.coords" :key="pt.id">
                <circle
                  :cx="pt.x"
                  :cy="pt.y"
                  :r="idx === trendChart.coords.length - 1 ? 4.5 : 4"
                  :class="[
                    'trend-dot',
                    {
                      'is-latest': idx === trendChart.coords.length - 1,
                      'is-lowest': idx === trendChart.minIdx && idx !== trendChart.coords.length - 1,
                    },
                  ]"
                />
              </g>
            </svg>
            <div class="trend-x-labels mono">
              <RouterLink
                v-for="(pt, idx) in trendChart.coords"
                :key="pt.id"
                :to="'/reports/' + pt.id"
                class="trend-x-item"
                :class="{ 'is-latest': idx === trendChart.coords.length - 1 }"
              >
                {{ pt.label }} · {{ pt.score }}
              </RouterLink>
            </div>
          </div>

          <div v-else class="growth-empty-box">
            <p class="muted">还没有已评分的复盘报告。完成一次模拟训练或正式模拟后，这里会自动绘制你的得分演化曲线。</p>
            <RouterLink to="/training" class="inline-link">去普通训练 →</RouterLink>
          </div>
        </article>

        <article class="surface growth-card">
          <header class="growth-card__head">
            <h2>五维能力维度</h2>
            <span v-if="radarChart.hasData" class="status-pill">
              {{ radarChart.lowestLabel }}优先加强
            </span>
            <span v-else class="status-pill neutral">五维待评估</span>
          </header>

          <div class="radar-legend">
            <span class="radar-legend__item">
              <i class="radar-swatch is-current" aria-hidden="true" />
              {{ radarChart.hasPrev ? '本次评估' : '首次评估' }}
            </span>
            <span v-if="radarChart.hasPrev" class="radar-legend__item">
              <i class="radar-swatch is-prev" aria-hidden="true" />
              前一次评估
            </span>
          </div>

          <div class="radar-svg-wrap">
            <svg
              class="radar-svg"
              viewBox="0 0 380 232"
              role="img"
              aria-label="五维能力覆盖对比维度图"
            >
              <polygon
                v-for="(ring, rIdx) in radarChart.rings"
                :key="rIdx"
                :points="ring"
                class="radar-ring"
              />
              <line
                v-for="spoke in radarChart.spokes"
                :key="spoke.x + '-' + spoke.y"
                :x1="radarChart.cx"
                :y1="radarChart.cy"
                :x2="spoke.x"
                :y2="spoke.y"
                class="radar-spoke"
              />

              <template v-if="radarChart.hasData">
                <!-- 下层：前一次能力基准图 -->
                <polygon v-if="radarChart.hasPrev" :points="radarChart.prevPolygon" class="radar-poly-prev" />
                <!-- 上层覆盖：本次评估提升图 -->
                <polygon :points="radarChart.currentPolygon" class="radar-poly-current" />

                <circle
                  v-for="v in radarChart.vertices"
                  :key="v.key"
                  :cx="v.curPt.x"
                  :cy="v.curPt.y"
                  r="3.8"
                  class="radar-vertex"
                  :class="{ 'is-lowest': v.key === radarChart.lowestKey }"
                />
              </template>

              <text
                v-for="v in radarChart.vertices"
                :key="'lbl-' + v.key"
                :x="v.labelPt.x"
                :y="v.labelPt.y"
                :text-anchor="v.anchor"
                dominant-baseline="middle"
                class="radar-label"
                :class="{ 'is-lowest': radarChart.hasData && v.key === radarChart.lowestKey }"
              >
                {{ v.label }}
                <template v-if="radarChart.hasData">
                  {{ ' ' + v.currentVal }}<template v-if="radarChart.hasPrev"> ({{ v.delta >= 0 ? '+' + v.delta : v.delta }})</template>
                </template>
              </text>
            </svg>
          </div>

          <footer class="radar-foot">
            <RouterLink v-if="radarChart.hasData" :to="radarChart.target" class="radar-cta">
              针对「{{ radarChart.lowestLabel }}」发起专项突破 →
            </RouterLink>
          </footer>
        </article>
      </section>

      <!-- 16 周练习热力日历 + 近期成长轨迹 -->
      <section class="growth-bottom">
        <article class="surface growth-card">
          <header class="growth-card__head">
            <h2>练习日历</h2>
            <span class="mono growth-meta-note">近 16 周 · 活跃 {{ heatmap.activeDays }} 天</span>
          </header>

          <div class="heatmap-wrap">
            <svg
              class="heatmap-svg"
              viewBox="0 0 347 148"
              role="img"
              :aria-label="`近 16 周练习日历，活跃 ${heatmap.activeDays} 天`"
            >
              <g v-for="cell in heatmap.cells" :key="cell.key">
                <rect
                  :x="cell.col * 22"
                  :y="cell.row * 18"
                  width="16"
                  height="14"
                  rx="3.5"
                  :class="['heat-cell', `heat-${cell.level}`, { 'is-future': cell.isFuture }]"
                >
                  <title>{{ cell.key }}：{{ cell.count }} 次训练记录</title>
                </rect>
              </g>
              <text
                v-for="m in heatmap.monthLabels"
                :key="m.col + m.text"
                :x="m.col * 22"
                y="142"
                class="heatmap-month"
              >
                {{ m.text }}
              </text>
            </svg>

            <div class="heatmap-foot">
              <p class="muted num">
                当前连续 {{ streakStats.current }} 天 · 历史最长 {{ streakStats.longest }} 天 · 近四周日均有效作答 {{ streakStats.avgDailyMins }} 分钟
              </p>
              <div class="heatmap-legend" aria-hidden="true">
                <span>少</span>
                <i class="heat-dot heat-0" />
                <i class="heat-dot heat-1" />
                <i class="heat-dot heat-2" />
                <i class="heat-dot heat-3" />
                <i class="heat-dot heat-4" />
                <span>多</span>
              </div>
            </div>
          </div>
        </article>

        <article class="surface growth-card">
          <header class="growth-card__head">
            <h2>近期成长轨迹</h2>
            <RouterLink to="/reports" class="radar-cta">全部报告 →</RouterLink>
          </header>

          <div v-if="trajectoryItems.length" class="trajectory-list">
            <RouterLink
              v-for="item in trajectoryItems"
              :key="item.id"
              :to="item.to"
              class="trajectory-item"
              :class="{ 'is-milestone': item.isMilestone }"
            >
              <div class="trajectory-item__main">
                <strong>{{ item.title }}</strong>
                <p class="num">{{ item.sub }}</p>
              </div>
              <span class="status-pill" :class="item.pillTone">{{ item.pill }}</span>
            </RouterLink>
          </div>
          <div v-else class="growth-empty-box">
            <p class="muted">暂无近期训练轨迹。先从简历项目或题库挑选一题开始练习吧。</p>
            <RouterLink to="/training" class="inline-link">开始模拟训练 →</RouterLink>
          </div>
        </article>
      </section>
    </div>
  </main>
</template>
