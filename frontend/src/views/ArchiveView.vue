<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api, moduleRequest, showError } from '../api'
import { useAuth } from '../stores/auth'
import type { Page, Project, Summary } from '../types'
import SegmentedControl from '../components/SegmentedControl.vue'

type HistoryRow = {
  sessionId: string
  mode: string
  endedAt: number
  status: string
}

type AnswerEval = {
  totalScore: number
  source: string
  coveredPoints: string
  missingPoints: string
  suggestions: string
}

type ReportAnswer = {
  id: string
  categoryId: number | null
  topic: string | null
  stage: string
  question: string
  referencePoints: string[]
  text: string | null
  effectiveMs: number
  evaluation: AnswerEval | null
}

type ReportDetail = HistoryRow & {
  answers: ReportAnswer[]
  summary: {
    totalScore: number | null
    dimensionScores: Record<string, number>
    weaknessTags: string
  } | null
}

type ArchiveCardItem = {
  id: string
  sessionId: string
  answerId: string
  categoryId: number | null
  title: string
  topic: string
  dimensionLabel: string
  modeLabel: string
  firstDate: string
  firstScore: number
  firstText: string
  missingPoints: string
  improvedDate: string | null
  improvedScore: number | null
  improvedText: string
  coveredPoints: string
  skeleton: string
  attemptCount: number
  endedAt: number
}

type StoredArchiveState = {
  checkedToday: Record<string, string>
  masteredIds: string[]
}

const router = useRouter()
const auth = useAuth()
const busy = ref(false)
const retraining = ref(false)
const failure = ref('')

const activeTab = ref<'weakness' | 'highlight' | 'projects'>('weakness')
const statusFilter = ref<'all' | 'due' | 'progress' | 'mastered'>('all')
const keyword = ref('')
const selectedId = ref('')
const selectedProjectId = ref('')

const reports = ref<ReportDetail[]>([])
const projectEntries = ref<(Project & { resumeName: string })[]>([])
const archiveState = ref<StoredArchiveState>({ checkedToday: {}, masteredIds: [] })

const modeMap: Record<string, string> = {
  NORMAL: '普通训练',
  SPECIAL: '专项训练',
  FORMAL: '正式模拟',
}

const stageMap: Record<string, string> = {
  INTRODUCTION: '自我介绍',
  PROJECT: '项目深挖',
  TECHNICAL: '技术问答',
}

const dimMap: Record<string, string> = {
  completeness: '完整性维度',
  accuracy: '准确性维度',
  structure: '结构维度',
  relevance: '相关性维度',
  expression: '表达维度',
}

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function shortDate(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

function storageKey(): string {
  return `mianxu.archive.${auth.user?.id || 'guest'}`
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem(storageKey())
    if (!raw) return
    const parsed = JSON.parse(raw) as Partial<StoredArchiveState>
    archiveState.value = {
      checkedToday: parsed.checkedToday && typeof parsed.checkedToday === 'object' ? parsed.checkedToday : {},
      masteredIds: Array.isArray(parsed.masteredIds) ? parsed.masteredIds : [],
    }
  } catch {
    archiveState.value = { checkedToday: {}, masteredIds: [] }
  }
}

function saveLocalState() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(archiveState.value))
  } catch {
    // ignore storage quota errors
  }
}

function isMastered(id: string): boolean {
  return archiveState.value.masteredIds.includes(id)
}

function isCheckedToday(id: string): boolean {
  return archiveState.value.checkedToday[id] === todayKey()
}

function lowestDimensionLabel(report: ReportDetail): string {
  const entries = Object.entries(report.summary?.dimensionScores ?? {})
  if (!entries.length) return '综合维度'
  const lowest = entries.reduce((min, cur) => (cur[1] < min[1] ? cur : min), entries[0])
  return dimMap[lowest[0]] ?? '综合维度'
}

async function loadArchiveData() {
  busy.value = true
  failure.value = ''
  loadLocalState()
  try {
    const [historyPage, resumesPage] = await Promise.all([
      moduleRequest<Page<HistoryRow>>('GET', '/reports/history', undefined, {
        params: { page: 1, size: 30 },
      }),
      api.resumes(1, 20).catch(() => ({ total: 0, page: 1, size: 20, records: [] as Summary[] })),
    ])

    const completedRows = (historyPage?.records ?? [])
      .filter(r => r.status === 'COMPLETED')
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, 12)

    const confirmedResumes = (resumesPage?.records ?? [])
      .filter(r => r.confirmStatus === 'CONFIRMED')
      .slice(0, 6)

    const [reportResults, projectResults] = await Promise.all([
      Promise.allSettled(
        completedRows.map(row =>
          moduleRequest<ReportDetail>('GET', `/reports/sessions/${encodeURIComponent(row.sessionId)}`),
        ),
      ),
      Promise.allSettled(
        confirmedResumes.map(async (resume) => {
          const list = await api.projects(resume.id)
          return list.map(p => ({ ...p, resumeName: resume.originalName }))
        }),
      ),
    ])

    reports.value = reportResults
      .filter((r): r is PromiseFulfilledResult<ReportDetail> => r.status === 'fulfilled' && Boolean(r.value))
      .map(r => r.value)
      .sort((a, b) => a.endedAt - b.endedAt)

    projectEntries.value = projectResults
      .filter((r): r is PromiseFulfilledResult<(Project & { resumeName: string })[]> => r.status === 'fulfilled')
      .flatMap(r => r.value)
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '累积数据加载失败'
  } finally {
    busy.value = false
  }
}

// 聚合薄弱点复练条目（按题目或主题聚合首次作答与最新改进作答）
const weaknessItems = computed<ArchiveCardItem[]>(() => {
  const grouped = new Map<string, { report: ReportDetail; answer: ReportAnswer }[]>()

  for (const rep of reports.value) {
    for (const ans of rep.answers ?? []) {
      if (!ans.evaluation) continue
      const isWeak = Boolean(ans.evaluation.missingPoints?.trim()) || ans.evaluation.totalScore < 82
      if (!isWeak) continue
      const key = (ans.question || ans.topic || ans.id).trim()
      const list = grouped.get(key) ?? []
      list.push({ report: rep, answer: ans })
      grouped.set(key, list)
    }
  }

  const cards: ArchiveCardItem[] = []
  for (const [, attempts] of grouped.entries()) {
    attempts.sort((a, b) => a.report.endedAt - b.report.endedAt)
    const first = attempts[0]
    const latest = attempts[attempts.length - 1]
    const hasImprovement = attempts.length > 1
    const refSkeleton = latest.answer.referencePoints?.length
      ? latest.answer.referencePoints.slice(0, 4).join(' → ')
      : '结论先行 → 核心机制 → 边界与异常兜底 → 量化收益'

    cards.push({
      id: `weak-${first.answer.id}`,
      sessionId: latest.report.sessionId,
      answerId: latest.answer.id,
      categoryId: latest.answer.categoryId,
      title: latest.answer.question,
      topic: latest.answer.topic || stageMap[latest.answer.stage] || '核心问答',
      dimensionLabel: lowestDimensionLabel(latest.report),
      modeLabel: modeMap[latest.report.mode] ?? latest.report.mode,
      firstDate: shortDate(first.report.endedAt),
      firstScore: first.answer.evaluation?.totalScore ?? 0,
      firstText: first.answer.text || '（当次仅保留语音或未展开关键论据）',
      missingPoints: first.answer.evaluation?.missingPoints || first.answer.evaluation?.suggestions || '需补充边界条件与量化指标',
      improvedDate: hasImprovement ? shortDate(latest.report.endedAt) : null,
      improvedScore: hasImprovement ? (latest.answer.evaluation?.totalScore ?? null) : null,
      improvedText: hasImprovement && latest.answer.text
        ? latest.answer.text
        : (latest.answer.evaluation?.suggestions || '建议围绕参考要点重构回答：先给出明确结论，再展开关键机制与线上量化收益。'),
      coveredPoints: latest.answer.evaluation?.coveredPoints || (latest.answer.referencePoints?.slice(0, 3).join(' · ') || '结构清晰 · 论据完整'),
      skeleton: refSkeleton,
      attemptCount: attempts.length,
      endedAt: latest.report.endedAt,
    })
  }

  return cards.sort((a, b) => b.endedAt - a.endedAt)
})

// 聚合高分表达条目（得分 >= 80 的优质作答）
const highlightItems = computed<ArchiveCardItem[]>(() => {
  const list: ArchiveCardItem[] = []
  for (const rep of [...reports.value].sort((a, b) => b.endedAt - a.endedAt)) {
    for (const ans of rep.answers ?? []) {
      if (!ans.evaluation || ans.evaluation.totalScore < 80 || !ans.text) continue
      const refSkeleton = ans.referencePoints?.length
        ? ans.referencePoints.slice(0, 4).join(' → ')
        : '结论先行 → 方案权衡 → 落地指标'
      list.push({
        id: `high-${ans.id}`,
        sessionId: rep.sessionId,
        answerId: ans.id,
        categoryId: ans.categoryId,
        title: ans.question,
        topic: ans.topic || stageMap[ans.stage] || '高分回答',
        dimensionLabel: '高分表达沉淀',
        modeLabel: modeMap[rep.mode] ?? rep.mode,
        firstDate: shortDate(rep.endedAt),
        firstScore: ans.evaluation.totalScore,
        firstText: ans.text,
        missingPoints: ans.evaluation.missingPoints || '无明显遗漏点',
        improvedDate: shortDate(rep.endedAt),
        improvedScore: ans.evaluation.totalScore,
        improvedText: ans.evaluation.suggestions || '该回答结构扎实，可作为后续正式模拟的标准表达模板。',
        coveredPoints: ans.evaluation.coveredPoints || '核心得分点已完整覆盖',
        skeleton: refSkeleton,
        attemptCount: 1,
        endedAt: rep.endedAt,
      })
    }
  }
  return list
})

const tabOptions = computed(() => [
  { value: 'weakness', label: `薄弱点复练 ${weaknessItems.value.length}` },
  { value: 'highlight', label: `高分表达 ${highlightItems.value.length}` },
  { value: 'projects', label: `项目案例库 ${projectEntries.value.length}` },
])

function itemStatus(item: ArchiveCardItem): 'mastered' | 'progress' | 'due' {
  if (isMastered(item.id)) return 'mastered'
  if (isCheckedToday(item.id) || (item.improvedScore != null && item.improvedScore >= 82)) return 'progress'
  return 'due'
}

// 顶部今日复练打卡任务卡（最多取 4 张）
const checkinTasks = computed(() => {
  const pool = weaknessItems.value.filter(item => !isMastered(item.id)).slice(0, 4)
  let foundCurrent = false
  return pool.map((item, idx) => {
    const done = isCheckedToday(item.id)
    let state: 'done' | 'current' | 'pending' = 'pending'
    if (done) {
      state = 'done'
    } else if (!foundCurrent) {
      state = 'current'
      foundCurrent = true
    }
    return {
      ...item,
      orderLabel: String(idx + 1).padStart(2, '0'),
      state,
      estMinutes: idx % 2 === 0 ? 4 : 5,
    }
  })
})

const checkedCount = computed(() => checkinTasks.value.filter(t => t.state === 'done').length)
const remainingTasks = computed(() => checkinTasks.value.filter(t => t.state !== 'done'))

const streakDays = computed(() => {
  const daySet = new Set<string>()
  for (const r of reports.value) {
    const d = new Date(r.endedAt)
    daySet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  }
  for (const val of Object.values(archiveState.value.checkedToday)) {
    if (val) daySet.add(val)
  }
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  let streak = 0
  for (let i = 0; i < 365; i += 1) {
    const d = new Date(today.getTime() - i * 86400_000)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (daySet.has(key)) streak += 1
    else if (i > 0) break
  }
  return streak
})

const activePool = computed(() =>
  activeTab.value === 'highlight' ? highlightItems.value : weaknessItems.value,
)

const statusCounts = computed(() => {
  const counts = { all: activePool.value.length, due: 0, progress: 0, mastered: 0 }
  for (const item of activePool.value) {
    counts[itemStatus(item)] += 1
  }
  return counts
})

const filteredList = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return activePool.value.filter((item) => {
    if (statusFilter.value !== 'all' && itemStatus(item) !== statusFilter.value) return false
    if (!q) return true
    return (
      item.title.toLowerCase().includes(q) ||
      item.topic.toLowerCase().includes(q) ||
      item.missingPoints.toLowerCase().includes(q)
    )
  })
})

const selectedItem = computed(() =>
  filteredList.value.find(i => i.id === selectedId.value) ?? filteredList.value[0] ?? null,
)

const selectedProject = computed(() =>
  projectEntries.value.find(p => p.id === selectedProjectId.value) ?? projectEntries.value[0] ?? null,
)

watch(filteredList, (list) => {
  if (list.length && !list.some(i => i.id === selectedId.value)) {
    selectedId.value = list[0].id
  }
}, { immediate: true })

watch(projectEntries, (list) => {
  if (list.length && !list.some(p => p.id === selectedProjectId.value)) {
    selectedProjectId.value = list[0].id
  }
}, { immediate: true })

function markCheckedIn(id: string) {
  archiveState.value.checkedToday = {
    ...archiveState.value.checkedToday,
    [id]: todayKey(),
  }
  saveLocalState()
}

function toggleMastered(id: string) {
  const set = new Set(archiveState.value.masteredIds)
  if (set.has(id)) {
    set.delete(id)
    ElMessage.info('已移回待复练列表')
  } else {
    set.add(id)
    markCheckedIn(id)
    ElMessage.success('已标记掌握并计入今日打卡')
  }
  archiveState.value.masteredIds = [...set]
  saveLocalState()
}

async function startRetrain(item: ArchiveCardItem) {
  markCheckedIn(item.id)
  if (item.categoryId != null) {
    retraining.value = true
    try {
      const link = await moduleRequest<{ id: string; targetSessionId: string }>(
        'POST',
        `/reports/sessions/${encodeURIComponent(item.sessionId)}/retrain`,
        { answerId: item.answerId },
      )
      await router.push(`/practice/${link.targetSessionId}`)
      return
    } catch (error) {
      showError(error)
    } finally {
      retraining.value = false
    }
  }
  await router.push('/practice')
}

function handleTaskCardClick(task: ArchiveCardItem) {
  activeTab.value = 'weakness'
  statusFilter.value = 'all'
  selectedId.value = task.id
  void startRetrain(task)
}

function handleNextCheckin() {
  const next = remainingTasks.value[0]
  if (next) handleTaskCardClick(next)
  else void router.push('/practice')
}

onMounted(() => {
  void loadArchiveData()
})
</script>

<template>
  <main class="page-shell archive-page">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>复盘</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">我的累积</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>我的累积</h1>
            </div>
            <p class="page-head__sub">沉淀复盘中提取的薄弱点、高分表达与项目案例，通过间隔复练将短板转化为稳定输出。</p>
          </div>
          <div class="page-head__actions">
            <SegmentedControl v-model="activeTab" :options="tabOptions" label="累积分类" />
          </div>
        </div>
      </div>
    </header>

    <div class="page-body" v-loading="busy">
      <el-alert v-if="failure" type="error" :title="failure" :closable="false">
        <el-button text @click="loadArchiveData">重试读取</el-button>
      </el-alert>

      <!-- 顶部：今日复练打卡任务卡组 -->
      <section class="surface checkin-deck" aria-label="今日复练打卡">
        <header class="checkin-deck__head">
          <div class="checkin-deck__title">
            <h2>今日复练打卡</h2>
            <span class="status-pill brand num">
              已打卡 {{ checkedCount }} / {{ checkinTasks.length || 0 }} · 连续 {{ streakDays }} 天
            </span>
          </div>
          <div v-if="checkinTasks.length" class="checkin-deck__progress">
            <div class="checkin-pips" aria-hidden="true">
              <span
                v-for="task in checkinTasks"
                :key="task.id"
                class="checkin-pip"
                :class="`is-${task.state}`"
              />
            </div>
            <button
              v-if="remainingTasks.length"
              type="button"
              class="checkin-next-btn"
              @click="handleNextCheckin"
            >
              按序打卡剩余 {{ remainingTasks.length }} 题 →
            </button>
            <span v-else class="status-pill good">今日打卡已全部完成</span>
          </div>
        </header>

        <div v-if="checkinTasks.length" class="checkin-cards">
          <article
            v-for="task in checkinTasks"
            :key="task.id"
            class="checkin-task-card"
            :class="`is-${task.state}`"
            @click="selectedId = task.id; activeTab = 'weakness'"
          >
            <div class="checkin-task__top">
              <span
                class="status-pill"
                :class="task.state === 'done' ? 'good' : task.state === 'current' ? 'brand' : ''"
              >
                {{ task.state === 'done' ? '✓ 已打卡' : task.state === 'current' ? '当前待打卡' : '待打卡' }}
              </span>
              <span class="checkin-task__no mono">{{ task.orderLabel }}</span>
            </div>

            <h3 class="checkin-task__title">{{ task.title }}</h3>

            <div class="checkin-task__foot num">
              <template v-if="task.state === 'done'">
                <span class="is-done-note">
                  今日已完成 · {{ task.improvedScore != null ? `${task.firstScore} → ${task.improvedScore} 分` : `${task.firstScore} 分复练` }}
                </span>
              </template>
              <button
                v-else
                type="button"
                class="checkin-task__go"
                @click.stop="handleTaskCardClick(task)"
              >
                预计 {{ task.estMinutes }} 分钟 · {{ task.state === 'current' ? '立即复练打卡 →' : '去打卡 →' }}
              </button>
            </div>
          </article>
        </div>

        <div v-else class="checkin-empty">
          <p class="muted">
            当前没有待打卡的薄弱题。完成模拟训练并生成复盘报告后，系统会自动提取失分与遗漏题目生成每日打卡任务卡。
          </p>
          <RouterLink to="/training" class="inline-link">去模拟训练生成题目 →</RouterLink>
        </div>
      </section>

      <!-- 项目案例库视图 -->
      <section v-if="activeTab === 'projects'" class="archive-workspace">
        <div class="surface archive-list-panel">
          <header class="archive-list__head">
            <h2>已确认项目案例</h2>
            <span class="mono growth-meta-note">共 {{ projectEntries.length }} 个项目</span>
          </header>

          <div v-if="projectEntries.length" class="archive-cards">
            <button
              v-for="(proj, idx) in projectEntries"
              :key="proj.id"
              type="button"
              class="archive-item-card"
              :class="{ 'is-selected': selectedProject?.id === proj.id }"
              @click="selectedProjectId = proj.id"
            >
              <div class="archive-item__head">
                <strong>{{ String(idx + 1).padStart(2, '0') }} · {{ proj.name }}</strong>
                <span class="status-pill brand">V{{ proj.version }}</span>
              </div>
              <p class="archive-item__desc">{{ proj.responsibility || proj.goal || '已确认项目职责与技术栈' }}</p>
              <div class="archive-item__meta mono">
                {{ proj.resumeName }} · {{ proj.techStack.slice(0, 4).join(' / ') || '通用技术栈' }}
              </div>
            </button>
          </div>
          <el-empty v-else description="还没有已确认的简历项目案例">
            <RouterLink to="/resumes" class="inline-link">去校对并确认简历 →</RouterLink>
          </el-empty>
        </div>

        <aside class="surface archive-detail-panel">
          <template v-if="selectedProject">
            <header class="archive-detail__head">
              <h2>项目问答卡片 · {{ selectedProject.name }}</h2>
              <span class="status-pill good">可用于正式模拟</span>
            </header>

            <div class="project-case-grid">
              <div class="surface-sunken">
                <span class="case-label">项目目标与背景</span>
                <p>{{ selectedProject.goal || '待在简历校对页补充量化业务背景' }}</p>
              </div>
              <div class="surface-sunken">
                <span class="case-label">本人核心职责</span>
                <p>{{ selectedProject.responsibility || '—' }}</p>
              </div>
              <div class="surface-sunken">
                <span class="case-label">关键难点与解决方案</span>
                <p>{{ [selectedProject.difficulty, selectedProject.solution].filter(Boolean).join('；') || '待补充核心技术难点与权衡过程' }}</p>
              </div>
              <div class="surface-sunken">
                <span class="case-label">量化产出与反思改进</span>
                <p>{{ [selectedProject.result, selectedProject.improvement].filter(Boolean).join('；') || '待补充性能/业务指标收益' }}</p>
              </div>
            </div>

            <div class="archive-detail__actions">
              <el-button type="primary" @click="router.push('/formal')">用项目开始正式模拟 →</el-button>
              <el-button @click="router.push('/projects')">前往项目资料页</el-button>
            </div>
          </template>
          <el-empty v-else description="选择左侧项目查看结构化面试要点" />
        </aside>
      </section>

      <!-- 薄弱点复练 / 高分表达 双栏对比工作区 -->
      <section v-else class="archive-workspace">
        <div class="surface archive-list-panel">
          <div class="archive-toolbar">
            <div class="archive-filter-pills" role="group" aria-label="掌握状态筛选">
              <button
                type="button"
                class="filter-pill num"
                :class="{ 'is-active-brand': statusFilter === 'all' }"
                @click="statusFilter = 'all'"
              >
                <i class="pill-dot" />全部 {{ statusCounts.all }}
              </button>
              <button
                type="button"
                class="filter-pill is-warn num"
                :class="{ 'is-active': statusFilter === 'due' }"
                @click="statusFilter = 'due'"
              >
                <i class="pill-dot" />今日到期 {{ statusCounts.due }}
              </button>
              <button
                type="button"
                class="filter-pill is-neutral num"
                :class="{ 'is-active': statusFilter === 'progress' }"
                @click="statusFilter = 'progress'"
              >
                巩固中 {{ statusCounts.progress }}
              </button>
              <button
                type="button"
                class="filter-pill is-good num"
                :class="{ 'is-active': statusFilter === 'mastered' }"
                @click="statusFilter = 'mastered'"
              >
                <i class="pill-dot" />已掌握 {{ statusCounts.mastered }}
              </button>
            </div>

            <el-input
              v-model="keyword"
              clearable
              placeholder="搜索知识点或原题…"
              aria-label="搜索知识点或原题"
              class="archive-search"
            />
          </div>

          <div v-if="filteredList.length" class="archive-cards">
            <button
              v-for="item in filteredList"
              :key="item.id"
              type="button"
              class="archive-item-card"
              :class="{ 'is-selected': selectedItem?.id === item.id }"
              @click="selectedId = item.id"
            >
              <div class="archive-item__head">
                <strong>{{ item.title }}</strong>
                <span
                  class="status-pill"
                  :class="itemStatus(item) === 'mastered' ? 'good' : itemStatus(item) === 'progress' ? 'brand' : ''"
                >
                  {{ itemStatus(item) === 'mastered' ? '已掌握' : itemStatus(item) === 'progress' ? '巩固中' : '今日到期' }}
                </span>
              </div>
              <p class="archive-item__desc">
                {{ activeTab === 'highlight' ? `得分亮点：${item.coveredPoints}` : `遗漏点：${item.missingPoints}` }}
              </p>
              <div class="archive-item__meta mono">
                {{ item.dimensionLabel }} · {{ item.topic }} · {{ item.firstDate }}
                <template v-if="item.improvedScore != null && item.attemptCount > 1">
                  复练得分 {{ item.firstScore }} → {{ item.improvedScore }}
                </template>
                <template v-else>
                  {{ item.modeLabel }} {{ item.firstScore }} 分
                </template>
              </div>
            </button>
          </div>

          <el-empty
            v-else
            :description="activeTab === 'highlight' ? '暂无 80 分以上的高分表达记录' : '当前筛选下没有待复练条目'"
          >
            <RouterLink to="/training" class="inline-link">去模拟训练积累作答 →</RouterLink>
          </el-empty>
        </div>

        <aside class="surface archive-detail-panel">
          <template v-if="selectedItem">
            <header class="archive-detail__head">
              <h2>复练对比 · 原答 vs 改进</h2>
              <span
                class="status-pill"
                :class="itemStatus(selectedItem) === 'mastered' ? 'good' : itemStatus(selectedItem) === 'progress' ? 'brand' : ''"
              >
                {{ itemStatus(selectedItem) === 'mastered' ? '已掌握' : itemStatus(selectedItem) === 'progress' ? '巩固中' : '今日到期' }}
              </span>
            </header>

            <div class="compare-box is-original">
              <div class="compare-box__head mono">
                <span>首次作答摘录 · {{ selectedItem.firstDate }}</span>
                <strong>{{ selectedItem.firstScore }} 分</strong>
              </div>
              <blockquote class="compare-box__quote">“{{ selectedItem.firstText }}”</blockquote>
              <p class="compare-box__note">
                {{ activeTab === 'highlight' ? `覆盖要点：${selectedItem.coveredPoints}` : `问题：${selectedItem.missingPoints}` }}
              </p>
            </div>

            <div class="compare-box is-improved">
              <div class="compare-box__head mono">
                <span>
                  {{ selectedItem.improvedDate && selectedItem.attemptCount > 1 ? `复练改进回答 · ${selectedItem.improvedDate}` : '改进方向与目标表达' }}
                </span>
                <strong v-if="selectedItem.improvedScore != null && selectedItem.attemptCount > 1">
                  {{ selectedItem.improvedScore }} 分
                  ({{ selectedItem.improvedScore - selectedItem.firstScore >= 0 ? '+' : '' }}{{ selectedItem.improvedScore - selectedItem.firstScore }})
                </strong>
                <strong v-else>目标 85+ 分</strong>
              </div>
              <blockquote class="compare-box__quote">“{{ selectedItem.improvedText }}”</blockquote>
              <p class="compare-box__note">已沉淀要点：{{ selectedItem.coveredPoints }}</p>
            </div>

            <div class="skeleton-strip">
              <span class="skeleton-strip__label">参考表达骨架</span>
              <strong class="skeleton-strip__flow">{{ selectedItem.skeleton }}</strong>
            </div>

            <div class="archive-detail__actions">
              <el-button
                type="primary"
                :loading="retraining"
                @click="startRetrain(selectedItem)"
              >
                再答一次对比 →
              </el-button>
              <el-button @click="toggleMastered(selectedItem.id)">
                {{ isMastered(selectedItem.id) ? '移回待复练' : '标记已掌握' }}
              </el-button>
              <RouterLink :to="'/reports/' + selectedItem.sessionId" class="inline-link">
                查看原报告
              </RouterLink>
            </div>
          </template>

          <el-empty v-else description="选择左侧条目查看原答与改进对比" />
        </aside>
      </section>
    </div>
  </main>
</template>
