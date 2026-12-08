<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Right, Upload } from '@element-plus/icons-vue'
import { api, showError } from '../api'
import { dateTime } from '../types'
import type { Summary } from '../types'
import UploadDialog from '../components/UploadDialog.vue'
import DeleteResumeButton from '../components/DeleteResumeButton.vue'
import PrepRail from '../components/PrepRail.vue'
import SegmentedControl from '../components/SegmentedControl.vue'

const resumeFilters = [
  { value: 'all', label: '全部' },
  { value: 'DRAFT', label: '待校对' },
  { value: 'CONFIRMED', label: '已确认' },
]

const loading = ref(true)
const error = ref('')
const records = ref<Summary[]>([])
const total = ref(0)
const page = ref(1)
const filter = ref('all')
const uploadOpen = ref(false)

const visible = computed(() =>
  records.value.filter(r => filter.value === 'all' || r.confirmStatus === filter.value),
)

const uploadedDates = computed(() =>
  Object.fromEntries(
    records.value.map(({ id, createdAt }) => [id, dateTime(createdAt)]),
  ),
)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api.resumes(page.value, 8)
    records.value = result.records
    total.value = result.total
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
    showError(e)
  } finally {
    loading.value = false
  }
}

async function afterDelete() {
  if (records.value.length === 1 && page.value > 1) page.value--
  await load()
}

onMounted(load)
</script>

<template>
  <main class="page-shell resume-workspace">
    <header class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>准备</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">我的简历</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>我的简历</h1>
              <span class="count-pill num">{{ total }} 份</span>
            </div>
            <p class="page-head__sub">PDF / Word，最大 10 MB。每份简历可独立校对与确认。</p>
          </div>
          <div class="page-head__actions">
            <el-button type="primary" @click="uploadOpen = true">上传简历</el-button>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <PrepRail v-if="!loading && !error" :records="records" />

      <section class="resume-library" aria-labelledby="resume-library-title">
        <div class="resume-library__heading">
          <div>
            <h2 id="resume-library-title">简历列表</h2>
            <p v-if="total > 0" class="fine-print">
              状态筛选作用于当前页，全部 {{ total }} 份简历可通过分页查看。
            </p>
          </div>
          <SegmentedControl v-model="filter" :options="resumeFilters" label="当前页状态筛选" />
        </div>

        <el-skeleton v-if="loading" :rows="5" animated class="loading-block" />
        <el-result v-else-if="error" icon="warning" title="暂时无法加载简历" :sub-title="error">
          <template #extra><el-button @click="load">重新加载</el-button></template>
        </el-result>

        <div v-else-if="visible.length" class="resume-grid">
          <article v-for="resume in visible" :key="resume.id" class="resume-card">
            <div class="card-top">
              <span class="file-badge">
                {{ resume.originalName.match(/\.(pdf|docx?)$/i)?.[1]?.toUpperCase() || 'FILE' }}
              </span>
              <span
                class="status-pill"
                :class="{
                  confirmed: resume.confirmStatus === 'CONFIRMED',
                  failed: resume.parseStatus === 'FAILED' && resume.confirmStatus !== 'CONFIRMED',
                }"
              >
                {{
                  resume.confirmStatus === 'CONFIRMED'
                    ? '已确认'
                    : resume.parseStatus === 'FAILED'
                      ? '待手动补充'
                      : '待校对'
                }}
              </span>
            </div>

            <h3 :title="resume.originalName">{{ resume.originalName.replace(/\.[^.]+$/, '') }}</h3>

            <p class="resume-card__meta mono">
              上传于 {{ uploadedDates[resume.id] }}<template v-if="resume.version > 0"> · V{{ resume.version }}</template>
            </p>

            <p class="card-hint">
              {{
                resume.confirmStatus === 'CONFIRMED'
                  ? '可以选择已确认的项目继续准备。'
                  : resume.parseStatus === 'SUCCESS'
                    ? '已提取文字，请核对项目名称与本人职责。'
                    : resume.parseStatus === 'FAILED'
                      ? '原文件已保留，可以参照原文手动填写。'
                      : '文件正在处理中，请稍后刷新查看。'
              }}
            </p>

            <div class="card-actions">
              <router-link
                v-if="resume.confirmStatus === 'CONFIRMED'"
                class="card-primary"
                :to="{ path: '/projects', query: { resumeId: resume.id } }"
              >
                选择项目 <span aria-hidden="true">→</span>
              </router-link>
              <router-link v-else class="card-primary" :to="'/resumes/' + resume.id">
                继续校对 <span aria-hidden="true">→</span>
              </router-link>

              <router-link
                v-if="resume.confirmStatus === 'CONFIRMED'"
                class="card-secondary"
                :to="'/resumes/' + resume.id"
                aria-label="查看详情与版本"
                title="查看详情与版本"
              >
                查看详情
              </router-link>

              <DeleteResumeButton :resume="resume" compact @deleted="afterDelete" />
            </div>
          </article>

          <button
            v-if="visible.length && visible.length < 4"
            type="button"
            class="resume-add-card"
            @click="uploadOpen = true"
          >
            <span class="resume-add-card__icon"><el-icon aria-hidden="true"><Upload /></el-icon></span>
            <strong>再上传一份简历</strong>
            <span class="fine-print">PDF / Word，最大 10 MB；每份简历可独立校对与确认。</span>
            <span class="resume-add-card__cta">
              选择文件 <el-icon aria-hidden="true"><Right /></el-icon>
            </span>
          </button>
        </div>

        <el-empty
          v-else
          :description="records.length ? '本页暂无该状态的简历' : '还没有简历。从你的第一份经历开始。'"
        >
          <el-button v-if="!records.length" type="primary" @click="uploadOpen = true">上传第一份简历</el-button>
          <el-button v-else @click="filter = 'all'">查看全部</el-button>
        </el-empty>

        <div class="resume-library__footer">
          <span v-if="total > 0" class="mono fine-print">
            共 {{ total }} 份 · 第 {{ page }} / {{ Math.max(1, Math.ceil(total / 8)) }} 页
          </span>
          <div class="resume-library__footer-right">
            <el-button text :loading="loading" @click="load">刷新列表 ↻</el-button>
            <el-pagination
              v-if="total > 8"
              v-model:current-page="page"
              background
              :page-size="8"
              :total="total"
              layout="prev, pager, next"
              @current-change="load"
            />
          </div>
        </div>
      </section>
    </div>

    <UploadDialog v-model="uploadOpen" />
  </main>
</template>
