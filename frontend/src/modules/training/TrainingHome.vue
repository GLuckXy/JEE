<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ElAlert, ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from 'element-plus'
import SegmentedControl from '../../components/SegmentedControl.vue'
import { api, duration, message, sessionPath, stateLabel } from './api'

const props = defineProps({ mode: { type: String, required: true } })
const router = useRouter()
const route = useRoute()
const goals = {
  expression: '表达 · 先说结论，再用一个具体例子说明',
  completeness: '完整性 · 逐条回答题目的各个条件',
  accuracy: '准确性 · 解释原理并给出反例',
  relevance: '相关性 · 结合目标岗位的实际情景作答',
  structure: '结构 · 按问题、方案、验证组织回答',
  technical: '技术 · 推演具体场景和边界条件',
  analysis: '分析 · 解释方案取舍与验证方法',
  practice: '实践 · 说明个人贡献和实际效果',
  fit: '岗位匹配 · 用经历说明岗位要求',
}
const goal = computed(() => special.value && goals[route.query.dimension])
const special = computed(() => props.mode === 'SPECIAL')
const modeOptions = [
  { value: '/training', label: '普通自选' },
  { value: '/practice', label: '专项突破' },
]
const roles = ref([])
const roleId = ref('')
const questions = ref([])
const specialties = ref({ topics: [], types: [], recommendations: [] })
const history = ref([])
const filter = ref('topic')
const filterValue = ref('')
const selected = ref([])
const practiceCount = ref({})
const practiceLoaded = ref(false)
const orderOpen = ref(true)
const sourceKey = ref('')
const sourceAnswers = ref([])
const sourceOpen = ref(false)
const sourceLoading = ref(false)
const sourceError = ref('')
const error = ref('')
const loading = ref(true)
const creating = ref(false)
const search = ref('')
const topicFilter = ref('')
const typeFilter = ref('')
const showAll = ref(false)
const expandedPrompts = ref([])

const previewCount = 6
const maxSelected = 10
const typeLabels = { EASY: '基础', MEDIUM: '进阶', HARD: '挑战' }
const minutesByType = { EASY: 3, MEDIUM: 5, HARD: 8 }
const typeLabel = (value) => typeLabels[value] || value
const typeTone = (value) => (value === 'HARD' ? '' : value === 'MEDIUM' ? 'good' : 'brand')
const topicOptions = computed(() => [...new Set(questions.value.map((q) => q.topic))])
const typeOptions = computed(() => [...new Set(questions.value.map((q) => q.type))])

function estimate(q) {
  const base = minutesByType[q.type] || 5
  return base + ((q.prompt || '').length > 120 ? 1 : 0)
}
const countOf = (id) => practiceCount.value[String(id)] || 0
const practicedCount = computed(() => questions.value.filter((q) => countOf(q.id) > 0).length)
const estimatedTotal = computed(() => selected.value.reduce((sum, id) => {
  const q = questions.value.find((item) => item.id === id)
  return sum + (q ? estimate(q) : 0)
}, 0))
const atLimit = computed(() => selected.value.length >= maxSelected)
const isDisabled = (q) => creating.value || (atLimit.value && !selected.value.includes(q.id))

const unfinished = computed(() => history.value.filter(({ state }) => state === 'ACTIVE' || state === 'PAUSED').slice(0, 3))
const candidates = computed(() => special.value
  ? questions.value.filter((q) => filterValue.value && q[filter.value] === filterValue.value)
  : questions.value)
const filteredCandidates = computed(() => {
  let list = candidates.value
  if (!special.value) {
    if (topicFilter.value) list = list.filter((q) => q.topic === topicFilter.value)
    if (typeFilter.value) list = list.filter((q) => q.type === typeFilter.value)
  }
  const keyword = search.value.trim().toLowerCase()
  if (keyword) list = list.filter((q) => q.title.toLowerCase().includes(keyword) || q.prompt.toLowerCase().includes(keyword))
  return list
})
const visibleCandidates = computed(() => showAll.value ? filteredCandidates.value : filteredCandidates.value.slice(0, previewCount))
const hiddenCount = computed(() => filteredCandidates.value.length - visibleCandidates.value.length)

const groupedCandidates = computed(() => {
  const groups = new Map()
  for (const q of visibleCandidates.value) {
    if (!groups.has(q.topic)) groups.set(q.topic, [])
    groups.get(q.topic).push(q)
  }
  return [...groups].map(([topic, items]) => ({
    topic,
    items,
    practiced: items.filter((q) => countOf(q.id) > 0).length,
  }))
})

const recommendations = computed(() => {
  const backend = (specialties.value.recommendations || []).slice(0, 2).map((r) => ({
    topic: r.topic, reason: r.reason || '近期作答有未覆盖的要点', source: 'weak',
  }))
  if (backend.length) return backend
  const byTopic = new Map()
  for (const q of questions.value) {
    const item = byTopic.get(q.topic) || { topic: q.topic, count: 0 }
    item.count += countOf(q.id)
    byTopic.set(q.topic, item)
  }
  return [...byTopic.values()].sort((a, b) => a.count - b.count).slice(0, 2).map((t) => ({
    topic: t.topic,
    reason: t.count === 0 ? '该考察点尚未练习' : `近期练习 ${t.count} 次，建议巩固`,
    source: 'coverage',
  }))
})

const sources = computed(() => [
  ...sourceAnswers.value.map((a) => ({
    key: a.id,
    questionId: a.questionId,
    answerId: a.id,
    title: a.questionTitle + ' · 第 ' + a.roundNumber + ' 轮 · ' + new Date(a.createdAt).toLocaleString('zh-CN'),
  })),
  ...specialties.value.recommendations.map((r) => ({
    key: r.questionId,
    questionId: r.questionId,
    title: (questions.value.find((q) => q.id === r.questionId)?.title || r.topic) + ' · 推荐题目',
  })),
])

let revision = 0
let sourcesRevision = 0

async function loadPracticeStats() {
  if (special.value) return
  const current = revision
  const rows = await api.counts(roleId.value)
  if (current !== revision) return
  practiceCount.value = Object.fromEntries(rows.map(r => [String(r.questionId), r.attempts]))
  practiceLoaded.value = true
}

async function loadSources() {
  const current = revision
  if (!special.value || !sourceOpen.value || loading.value || current === sourcesRevision) return
  sourcesRevision = current
  sourceLoading.value = true
  const records = await Promise.allSettled(
    history.value.filter((s) => s.roleId === roleId.value).slice(0, 15).map((s) => api.progress(s.id)),
  )
  if (current !== revision) return
  sourceAnswers.value = records
    .flatMap((r) => (r.status === 'fulfilled' ? r.value.answers : []))
    .sort((a, b) => b.createdAt - a.createdAt)
  if (records.some((r) => r.status === 'rejected')) sourceError.value = '部分历史回答加载失败，刷新页面可重试。'
  if (!sourceKey.value) sourceKey.value = sources.value[0]?.key || ''
  sourceLoading.value = false
}

async function loadRole() {
  const current = ++revision
  error.value = ''
  loading.value = true
  selected.value = []
  practiceCount.value = {}
  practiceLoaded.value = false
  orderOpen.value = true
  sourceKey.value = ''
  sourceAnswers.value = []
  sourceLoading.value = false
  sourceError.value = ''
  questions.value = []
  specialties.value = { topics: [], types: [], recommendations: [] }
  search.value = ''
  topicFilter.value = ''
  typeFilter.value = ''
  showAll.value = false
  expandedPrompts.value = []
  try {
    const [items, groups] = await Promise.all([api.questions(roleId.value), api.specialties(roleId.value)])
    if (current !== revision) return
    questions.value = items
    if (groups) {
      specialties.value = groups
      if (special.value) {
        filter.value = 'topic'
        const target = goal.value && (items.find(q => String(q.id) === route.query.question)
          || items.find(q => q.topic === groups.recommendations?.[0]?.topic) || items[0])
        filterValue.value = target?.topic || groups.topics[0] || ''
        if (target) {
          await nextTick()
          if (current === revision) selected.value = [target.id]
        }
      }
    }
  } catch (e) {
    if (current === revision) error.value = message(e)
  } finally {
    if (current === revision) {
      loading.value = false
      if (!special.value) void loadPracticeStats().catch(e => { if (current === revision) error.value = message(e) })
      if (!error.value) void loadSources()
    }
  }
}

onMounted(async () => {
  const current = revision
  try {
    const [sessions, availableRoles] = await Promise.all([api.history(), api.roles()])
    if (current !== revision) return
    history.value = sessions
    roles.value = availableRoles
    roleId.value = roles.value.find(r => String(r.id) === route.query.role)?.id || roles.value[0]?.id || ''
    if (!roleId.value) loading.value = false
  } catch (e) {
    if (current !== revision) return
    error.value = message(e)
    loading.value = false
  }
})
onBeforeUnmount(() => { revision++ })
watch(roleId, loadRole)
watch(sourceOpen, loadSources)
watch([filter, filterValue], () => { selected.value = [] })

function recommend(item) {
  filter.value = 'topic'
  filterValue.value = item.topic
  sourceKey.value = item.questionId
}

function practiceGroup(topic) {
  const ids = filteredCandidates.value.filter((q) => q.topic === topic).slice(0, maxSelected).map((q) => q.id)
  if (!ids.length) {
    error.value = '该考察点暂无可用题目。'
    return
  }
  error.value = ''
  selected.value = ids
  orderOpen.value = true
}

function toggle(id, checked) {
  if (checked && atLimit.value) {
    error.value = `每次最多选择 ${maxSelected} 道题，请先移除已选题目。`
    return
  }
  selected.value = checked ? [...selected.value, id] : selected.value.filter((value) => value !== id)
}

function togglePrompt(id) {
  const index = expandedPrompts.value.indexOf(id)
  if (index === -1) expandedPrompts.value.push(id)
  else expandedPrompts.value.splice(index, 1)
}

function clearSelected() {
  selected.value = []
  error.value = ''
}

function moveSelected(index, delta) {
  const target = index + delta
  if (target < 0 || target >= selected.value.length) return
  const next = [...selected.value]
  ;[next[index], next[target]] = [next[target], next[index]]
  selected.value = next
}

function removeSelected(id) {
  selected.value = selected.value.filter((value) => value !== id)
  error.value = ''
}

async function start(strategy) {
  if (creating.value) return
  creating.value = true
  error.value = ''
  try {
    const source = sources.value.find((item) => item.key === sourceKey.value)
    const input = { mode: props.mode, roleId: roleId.value, questionIds: selected.value }
    if (strategy) {
      input.source = { strategy, questionId: source?.questionId, answerId: source?.answerId }
    } else if (special.value) {
      input[filter.value] = filterValue.value
    }
    const result = await api.create(input)
    await router.push(sessionPath(result.mode, result.id))
  } catch (e) {
    error.value = message(e)
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <main :id="special ? 'practice' : 'interview'" class="page-shell training-app">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>训练</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">模拟训练</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>{{ special ? '专项训练' : '普通训练' }}</h1>
              <p v-if="goal" class="muted">本轮重点 · {{ goal }}</p>
            </div>
            <p class="page-head__sub">
              {{ special ? '按知识点或难度选题，也可以针对以前的答题记录复练。' : '自选岗位和题目，用文字或语音作答，提交后查看反馈。' }}
            </p>
          </div>
          <div class="page-head__actions">
            <SegmentedControl
              :model-value="special ? '/practice' : '/training'"
              :options="modeOptions"
              label="训练方式"
              @update:model-value="router.push($event)"
            />
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <ElAlert v-if="error" :title="error" type="error" :closable="false" show-icon />

      <div :class="special ? 'train-special-grid' : 'train-normal-stack'">
        <section :id="special ? undefined : 'interviewSetup'" class="surface train-setup">
          <div class="setup-line">
            <div class="setup-field">
              <label for="training-role">面试岗位</label>
              <ElSelect id="training-role" v-model="roleId" :disabled="creating || !roles.length">
                <ElOption v-for="role in roles" :key="role.id" :label="role.name" :value="role.id" />
              </ElSelect>
            </div>
            <template v-if="special">
              <div class="setup-field">
                <label for="training-filter">专项类别</label>
                <ElSelect
                  id="training-filter"
                  v-model="filter"
                  :disabled="loading || creating"
                  @change="filterValue = (filter === 'topic' ? specialties.topics : specialties.types)[0] || ''"
                >
                  <ElOption label="按知识点" value="topic" />
                  <ElOption label="按难度" value="type" />
                </ElSelect>
              </div>
              <div class="setup-field">
                <label for="training-filter-value">{{ filter === 'topic' ? '知识点' : '难度' }}</label>
                <ElSelect id="training-filter-value" v-model="filterValue" :disabled="loading || creating">
                  <ElOption
                    v-for="value in (filter === 'topic' ? specialties.topics : specialties.types)"
                    :key="value"
                    :label="value"
                    :value="value"
                  />
                </ElSelect>
              </div>
            </template>
            <div class="setup-metrics mono" aria-label="当前训练概况">
              <span><b>{{ filteredCandidates.length }}</b> 道可选</span>
              <span class="is-practiced"><b>{{ practicedCount }}</b> 道已练</span>
              <span>单次上限 <b>10</b> 题</span>
            </div>
          </div>

          <div v-if="!special && !loading && recommendations.length" class="recommend-strip">
            <span class="recommend-strip__label">推荐训练</span>
            <div class="recommend-chips">
              <div v-for="item in recommendations" :key="item.topic" class="recommend-chip">
                <span class="recommend-chip__text">
                  <strong>{{ item.topic }}</strong>
                  <small>· {{ item.reason }}</small>
                </span>
                <button
                  type="button"
                  class="recommend-chip__btn"
                  :disabled="creating"
                  @click="practiceGroup(item.topic)"
                >
                  练这组 →
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-if="special" class="surface train-weakness-panel">
          <h2>薄弱点与推荐</h2>
          <p v-if="!loading && !specialties.recommendations.length" class="muted">
            当前岗位暂无历史薄弱点，可先从下方题组开始。
          </p>
          <div v-for="item in specialties.recommendations" :key="item.questionId" class="recommendation surface-sunken">
            <strong>{{ item.topic }}</strong>
            <p class="muted">{{ item.reason }}</p>
            <ElButton text type="primary" :disabled="loading || creating" @click="recommend(item)">
              查看推荐题组 →
            </ElButton>
          </div>
        </section>
      </div>

      <details v-if="special" class="surface training-repractice" @toggle="sourceOpen = $event.currentTarget.open">
        <summary>按错题复练</summary>
        <div class="training-repractice__body">
          <p v-if="sourceLoading" role="status">正在加载历史回答…</p>
          <ElAlert v-if="sourceError" :title="sourceError" type="warning" :closable="false" show-icon />
          <div class="field">
            <label for="source-answer">来源回答或推荐题目</label>
            <ElSelect
              id="source-answer"
              v-model="sourceKey"
              :disabled="loading || sourceLoading || creating || !sources.length"
              placeholder="当前岗位暂无复练来源"
            >
              <ElOption v-for="source in sources" :key="source.key" :label="source.title" :value="source.key" />
            </ElSelect>
          </div>
          <div class="actions">
            <ElButton type="primary" :disabled="loading || sourceLoading || creating || !sourceKey" @click="start('ORIGINAL')">
              重答原题
            </ElButton>
            <ElButton :disabled="loading || sourceLoading || creating || !sourceKey" @click="start('SIMILAR')">
              练同知识点新题
            </ElButton>
          </div>
        </div>
      </details>

      <section class="surface question-panel">
        <div class="row-heading">
          <h2>{{ special ? '可练题组' : '岗位题目' }}</h2>
          <span class="status-pill brand num">已选 {{ selected.length }} / 10</span>
        </div>

        <div v-if="candidates.length" class="question-toolbar">
          <template v-if="!special">
            <ElSelect v-model="topicFilter" class="toolbar-select" placeholder="全部知识点" clearable :disabled="loading || creating">
              <ElOption v-for="value in topicOptions" :key="value" :label="value" :value="value" />
            </ElSelect>
            <ElSelect v-model="typeFilter" class="toolbar-select toolbar-select--short" placeholder="全部难度" clearable :disabled="loading || creating">
              <ElOption v-for="value in typeOptions" :key="value" :label="typeLabel(value)" :value="value" />
            </ElSelect>
          </template>
          <ElInput v-model="search" class="toolbar-search" placeholder="搜索题目关键词…" clearable :disabled="loading || creating" />
          <ElButton v-if="selected.length" text type="danger" :disabled="creating" @click="clearSelected">清空已选</ElButton>
        </div>

        <p v-if="loading" class="muted">正在加载题目…</p>
        <p v-else-if="!filteredCandidates.length" class="muted">当前条件下没有可用题目。</p>
        <template v-else>
          <div v-for="group in groupedCandidates" :key="group.topic" class="q-group">
            <div class="q-group__head">
              <span class="q-group__title">{{ group.topic }}</span>
              <span class="q-group__meta mono">{{ group.items.length }} 题 · 已练 {{ group.practiced }} 题</span>
              <ElButton text type="primary" size="small" :disabled="creating" @click="practiceGroup(group.topic)">
                按此考察点组卷 →
              </ElButton>
            </div>

            <article
              v-for="q in group.items"
              :key="q.id"
              class="question-card"
              :class="{
                'is-selected': selected.includes(q.id),
                'is-disabled': isDisabled(q),
                'is-practiced': countOf(q.id) > 0,
              }"
            >
              <div class="qc-head">
                <ElCheckbox :model-value="selected.includes(q.id)" :disabled="isDisabled(q)" @change="toggle(q.id, $event)">
                  <span class="qc-title">{{ q.title }}</span>
                </ElCheckbox>
                <div class="qc-badges mono">
                  <span class="status-pill" :class="typeTone(q.type)">{{ typeLabel(q.type) }}</span>
                  <span v-if="countOf(q.id)" class="qc-meta">已练 {{ countOf(q.id) }} 次</span>
                  <span v-else class="qc-meta">未练习</span>
                  <span class="qc-meta">· 预计 {{ estimate(q) }} 分钟</span>
                </div>
              </div>
              <p
                class="question-prompt"
                :class="{ open: expandedPrompts.includes(q.id) }"
                :title="expandedPrompts.includes(q.id) ? '点击收起题干' : '点击展开题干'"
                @click="togglePrompt(q.id)"
              >
                {{ q.prompt }}
              </p>
            </article>
          </div>

          <p v-if="hiddenCount > 0" class="fine-print q-more-hint">
            还有 {{ hiddenCount }} 道题未显示。
            <ElButton text type="primary" size="small" @click="showAll = !showAll">
              {{ showAll ? '收起' : '显示全部 ' + filteredCandidates.length + ' 题' }}
            </ElButton>
          </p>
        </template>
      </section>

      <div
        v-if="selected.length || special"
        class="train-actionbar"
        :class="{ 'is-sticky': selected.length > 0 }"
        role="region"
        aria-label="已选题目与开始训练"
      >
        <div class="ab-main">
          <div class="ab-summary num">
            <strong>{{ selected.length }} / 10 题</strong>
            <span v-if="selected.length">· 预计 {{ estimatedTotal }} 分钟</span>
            <span v-else-if="special" class="ab-hint">默认练习当前题组，最多 10 题</span>
            <span v-else class="ab-hint">勾选题目后即可开始</span>
          </div>
          <div class="ab-actions">
            <ElButton v-if="selected.length" text :disabled="creating" @click="orderOpen = !orderOpen">
              {{ orderOpen ? '收起顺序' : '调整顺序' }}
            </ElButton>
            <ElButton v-if="selected.length" text type="danger" :disabled="creating" @click="clearSelected">清空</ElButton>
            <ElButton
              type="primary"
              :loading="creating"
              :disabled="loading || !filteredCandidates.length || (!special && !selected.length)"
              @click="start()"
            >
              {{ selected.length ? '开始训练（' + selected.length + ' 题）' : '开始训练' }}
            </ElButton>
          </div>
        </div>

        <div v-if="orderOpen && selected.length" class="ab-order">
          <span class="ab-order__hint">作答顺序</span>
          <div class="ab-order__list">
            <div v-for="(id, index) in selected" :key="id" class="ab-order__item">
              <span class="mono ab-order__index">{{ index + 1 }}</span>
              <span class="ab-order__title">{{ questions.find((q) => q.id === id)?.title || id }}</span>
              <button type="button" :disabled="index === 0 || creating" aria-label="上移" @click="moveSelected(index, -1)">↑</button>
              <button type="button" :disabled="index === selected.length - 1 || creating" aria-label="下移" @click="moveSelected(index, 1)">↓</button>
              <button type="button" :disabled="creating" aria-label="移除" @click="removeSelected(id)">×</button>
            </div>
          </div>
        </div>
      </div>

      <section class="surface training-history" aria-labelledby="training-history-title">
        <div class="training-history__head">
          <div class="training-history__lead">
            <h2 id="training-history-title">继续训练</h2>
            <p v-if="!unfinished.length" class="muted">· 暂无进行中的训练，选好题目后即可开始。</p>
          </div>
          <RouterLink class="inline-link" to="/reports">查看全部历史与报告 →</RouterLink>
        </div>

        <ul v-if="unfinished.length" class="history-list">
          <li v-for="record in unfinished" :key="record.id">
            <RouterLink :to="sessionPath(record.mode, record.id)">
              {{ record.mode === 'SPECIAL' ? '专项训练' : '普通训练' }} ·
              {{ roles.find((role) => role.id === record.roleId)?.name || record.roleId }}
            </RouterLink>
            <span class="mono">
              {{ new Date(record.createdAt).toLocaleString('zh-CN') }} · {{ record.total }} 题 · {{ duration(record.effectiveMs) }}
            </span>
            <span class="status-pill" :class="record.state === 'ACTIVE' ? 'brand' : 'neutral'">
              {{ stateLabel(record.state) }}
            </span>
          </li>
        </ul>
      </section>
    </div>
  </main>
</template>
