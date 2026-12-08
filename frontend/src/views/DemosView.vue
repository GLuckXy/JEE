<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { moduleRequest, showError } from '../api'
import type { Page } from '../types'

type Job = { id: number; name: string }
type Demo = { id: number; jobId: number; title: string; introduction: string }
type Detail = Demo & {
  sourceNote: string
  stages: {
    id: number
    sortOrder: number
    title: string
    interviewerQuestion: string
    sampleAnswer: string
    followUp: string
    explanation: string
  }[]
}
type Step = { order: number; title: string; purpose: string }

const jobs = ref<Job[]>([])
const items = ref<Demo[]>([])
const guide = ref<Step[]>([])
const detail = ref<Detail>()
const jobId = ref<number>()
const page = ref(1)
const total = ref(0)
const busy = ref(false)
const error = ref('')
const drawerOpen = ref(false)
const selectedDemo = ref<Demo>()
const detailBusy = ref(false)
const detailError = ref('')
let listRevision = 0
let detailRevision = 0
let disposed = false

async function load() {
  const current = ++listRevision
  busy.value = true
  error.value = ''
  try {
    const result = await moduleRequest<Page<Demo>>('GET', '/content/demos', undefined, {
      params: { jobId: jobId.value, page: page.value, size: 12 },
    })
    if (current === listRevision) {
      items.value = result.records
      total.value = result.total
    }
  } catch (failure) {
    if (current === listRevision) {
      error.value = failure instanceof Error ? failure.message : '加载示范失败'
    }
  } finally {
    if (current === listRevision) busy.value = false
  }
}

async function show(item: Demo) {
  const current = ++detailRevision
  selectedDemo.value = item
  detail.value = undefined
  detailError.value = ''
  detailBusy.value = true
  drawerOpen.value = true
  try {
    const result = await moduleRequest<Detail>('GET', `/content/demos/${item.id}`)
    if (current === detailRevision && drawerOpen.value) detail.value = result
  } catch (failure) {
    if (current === detailRevision && drawerOpen.value) {
      detailError.value = failure instanceof Error ? failure.message : '加载示范详情失败'
    }
  } finally {
    if (current === detailRevision) detailBusy.value = false
  }
}

onMounted(async () => {
  void load()
  try {
    const [positions, steps] = await Promise.all([
      moduleRequest<Page<Job>>('GET', '/content/jobs', undefined, { params: { size: 100 } }),
      moduleRequest<Step[]>('GET', '/content/interview-guide'),
    ])
    if (!disposed) {
      jobs.value = positions.records
      guide.value = steps
    }
  } catch (failure) {
    if (!disposed) showError(failure)
  }
})

onBeforeUnmount(() => {
  disposed = true
  listRevision++
  detailRevision++
})
</script>

<template>
  <main class="page-shell demos-page">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>准备</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">典型示范</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>典型示范</h1>
            </div>
            <p class="page-head__sub">从开场到追问，观察候选人如何组织一段有依据的回答。</p>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <section v-if="guide.length" class="surface demo-guide" aria-label="面试流程">
        <article v-for="step in guide" :key="step.order" class="demo-guide__step">
          <span class="demo-step-number mono">{{ String(step.order).padStart(2, '0') }}</span>
          <h3>{{ step.title }}</h3>
          <p class="muted">{{ step.purpose }}</p>
        </article>
      </section>

      <section class="surface demo-library" v-loading="busy" aria-label="典型示范">
        <div class="demo-toolbar">
          <h2>岗位示范</h2>
          <el-select
            v-model="jobId"
            clearable
            placeholder="全部岗位"
            aria-label="按岗位筛选"
            class="demo-job-select"
            @change="page = 1; load()"
          >
            <el-option v-for="job in jobs" :key="job.id" :value="job.id" :label="job.name" />
          </el-select>
        </div>

        <el-alert v-if="error" :title="error" type="error" :closable="false">
          <el-button text @click="load">重试</el-button>
        </el-alert>
        <el-empty v-else-if="!busy && !items.length" description="暂时没有已发布的示范" />

        <div v-else class="demo-rows">
          <button
            v-for="item in items"
            :key="item.id"
            type="button"
            class="demo-row"
            aria-haspopup="dialog"
            :aria-pressed="drawerOpen && selectedDemo?.id === item.id"
            @click="show(item)"
          >
            <span class="demo-row__body">
              <strong>{{ item.title }}</strong>
              <small>{{ item.introduction }}</small>
            </span>
            <span class="demo-row__arrow" aria-hidden="true">→</span>
          </button>
        </div>

        <el-pagination
          v-if="total > 12"
          v-model:current-page="page"
          background
          :page-size="12"
          :total="total"
          layout="prev, pager, next"
          @current-change="load"
        />
      </section>
    </div>

    <el-drawer
      v-model="drawerOpen"
      class="demo-drawer"
      append-to-body
      direction="rtl"
      :title="detail?.title || selectedDemo?.title || '示范详情'"
      size="var(--demo-drawer-width)"
    >
      <el-skeleton v-if="detailBusy" :rows="6" animated aria-label="正在加载示范详情" />
      <el-alert v-else-if="detailError" :title="detailError" type="error" :closable="false">
        <el-button v-if="selectedDemo" text @click="show(selectedDemo)">重试</el-button>
      </el-alert>
      <template v-else-if="detail">
        <p class="muted demo-source">{{ detail.sourceNote }}</p>
        <article v-for="stage in detail.stages" :key="stage.id" class="demo-stage surface-sunken">
          <h3 class="num">{{ stage.sortOrder }}. {{ stage.title }}</h3>
          <p><strong>面试官：</strong>{{ stage.interviewerQuestion }}</p>
          <p><strong>示范回答：</strong>{{ stage.sampleAnswer }}</p>
          <p v-if="stage.followUp"><strong>追问：</strong>{{ stage.followUp }}</p>
          <p class="demo-stage__explain"><strong>讲解：</strong>{{ stage.explanation }}</p>
        </article>
      </template>
      <template #footer>
        <div v-if="detail" class="demo-drawer-actions">
          <el-button :tag="RouterLink" to="/training" type="primary" @click="drawerOpen = false">
            用普通训练练一次 →
          </el-button>
          <el-button :tag="RouterLink" to="/formal" @click="drawerOpen = false">去正式模拟 →</el-button>
        </div>
      </template>
    </el-drawer>
  </main>
</template>
