<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ElAlert, ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElProgress } from 'element-plus'
import VoiceRecorder from '../voice/VoiceRecorder.vue'
import AnswerFeedback from './AnswerFeedback.vue'
import { api, audioPath, duration, message, sessionPath, stateLabel } from './api'

const props = defineProps({ mode: { type: String, required: true } })
const route = useRoute()
const router = useRouter()
const id = String(route.params.id)
const session = ref(null)
const draft = ref('')
const transcription = ref(null)
const transcriptOptions = computed(() => {
  if (!transcription.value) return []
  const { rawText, text } = transcription.value
  const options = [{ label: '原始转写', text: rawText }]
  if (text !== rawText) options.push({ label: '纠错结果', text })
  return options
})
const audioId = ref(null)
const pendingAudio = shallowRef(null)
const voice = ref()
const recordPhase = ref('idle')
const services = ref(null)
const error = ref('')
const draftError = ref('')
const status = ref('')
const busy = ref('')
const evaluating = ref({})
const readUrl = ref('')
const clock = ref(0)
const special = computed(() => props.mode === 'SPECIAL')
const active = computed(() => session.value?.state === 'ACTIVE')
const answering = computed(() => session.value?.phase === 'ANSWERING')
const recording = computed(() => recordPhase.value !== 'idle')
const last = computed(() => session.value?.position + 1 === session.value?.total)
const records = computed(() => [...(session.value?.answers || [])].reverse())
const comparison = computed(() => session.value?.sourceAnswer &&
  (records.value.find((a) => a.position === session.value.position) || records.value[0]))
const tally = computed(() => new Set(records.value.map((a) => a.position)).size)
let alive = true
let sampledAt = 0
let ticker
let heartbeat
let saveTimer
let saving
let request
let ttsPlayer

function cursor() {
  return { position: session.value.position, roundNumber: session.value.roundNumber }
}

function draftInput() {
  return { ...cursor(), text: draft.value, audioId: audioId.value }
}

function accept(result, hydrate = true) {
  if (hydrate && (result.position !== session.value?.position || result.roundNumber !== session.value?.roundNumber
      || result.draftAudioId !== audioId.value || result.phase !== 'ANSWERING')) {
    transcription.value = null
  }
  if (session.value) {
    const known = new Map(session.value.answers.map((item) => [item.id, item]))
    result = {
      ...result,
      answers: result.answers.map((item) => {
        const previous = known.get(item.id)
        return previous?.evaluationState === 'READY' ? previous : item
      }),
    }
  }
  session.value = result
  sampledAt = performance.now()
  clock.value = result.effectiveMs
  if (hydrate) {
    draft.value = result.draft
    audioId.value = result.draftAudioId
  }
}

function resetSpeech() {
  ttsPlayer?.pause()
  ttsPlayer = null
  if (readUrl.value) URL.revokeObjectURL(readUrl.value)
  readUrl.value = ''
}

async function save() {
  if (!alive || !session.value || !active.value || !answering.value || busy.value || document.hidden || saving) return
  const input = draftInput()
  saving = api.draft(id, input)
  try {
    const result = await saving
    if (alive) {
      accept(result, false)
      draftError.value = ''
    }
  } catch (e) {
    if (alive) draftError.value = '草稿暂未保存。' + message(e)
  } finally {
    saving = null
  }
}

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, 350)
}

function clearAudio() {
  transcription.value = null
  audioId.value = null
  pendingAudio.value = null
  scheduleSave()
}

function onRecorded({ file }) {
  pendingAudio.value = file
}

async function upload() {
  if (!pendingAudio.value) return
  const asset = await api.upload(pendingAudio.value)
  audioId.value = asset.id
  pendingAudio.value = null
}

async function operate(label, callback) {
  if (busy.value || !session.value) return
  busy.value = label
  error.value = ''
  status.value = ''
  clearTimeout(saveTimer)
  try {
    if (saving) await saving.catch(() => {})
    await callback()
  } catch (e) {
    if (alive) error.value = message(e)
  } finally {
    if (alive) busy.value = ''
    if (label === '识别中' || label === '播报中') void save()
  }
}

function pause() {
  return operate('正在保存', async () => {
    if (recording.value) await voice.value?.stop()
    let failed = false
    try {
      await upload()
    } catch (e) {
      failed = true
      error.value = '录音上传失败。' + message(e)
    }
    accept(await api.action(id, 'pause', draftInput()))
    status.value = failed
      ? '文字和进度已保存。当前页面仍保留本段录音，可继续训练后重试上传。'
      : '已保存进度和草稿，可以刷新后继续。'
  })
}

function transition(action) {
  return operate('正在处理', async () => {
    const result = await api.action(id, action, cursor())
    if (action !== 'resume') {
      pendingAudio.value = null
      resetSpeech()
    }
    request = null
    accept(result)
    if (action === 'resume') status.value = '已继续训练。'
    if (action === 'end') status.value = '训练已结束，已提交的回答保存在历史记录中。'
  })
}

function saveAudio() {
  return operate('正在上传', async () => {
    await upload()
    accept(await api.draft(id, draftInput()))
    status.value = '录音已保存，可以回放或识别。'
  })
}

function transcribe() {
  return operate('识别中', async () => {
    await upload()
    accept(await api.draft(id, draftInput()))
    const result = await api.transcribe(id, { ...cursor(), audioId: audioId.value })
    const hasDraft = !!draft.value.trim()
    transcription.value = { rawText: result.rawText ?? result.text, text: result.text }
    if (!hasDraft) useTranscript(result.text)
    else status.value = '已保留当前草稿。展开转写结果可查看或替换。'
  })
}

function useTranscript(text) {
  draft.value = text.slice(0, 8000)
  status.value = text.length > 8000 ? '已填入前 8000 字，请校对后提交。' : '已填入转写结果，请校对后提交。'
  scheduleSave()
}

function speak() {
  return operate('播报中', async () => {
    resetSpeech()
    try {
      const blob = await api.speech(session.value.question.prompt)
      if (!alive) return
      readUrl.value = URL.createObjectURL(blob)
      ttsPlayer = new Audio(readUrl.value)
      await ttsPlayer.play().catch(() => {})
    } catch (e) {
      if (e.response?.data instanceof Blob) {
        try { e.response.data = JSON.parse(await e.response.data.text()) } catch { /* use generic request error */ }
      }
      throw e
    }
  })
}

function replaceAnswer(answer) {
  if (!alive || !session.value) return
  const items = session.value.answers
  session.value = {
    ...session.value,
    answers: items.some((a) => a.id === answer.id)
      ? items.map((a) => (a.id === answer.id ? answer : a))
      : [...items, answer],
  }
}

async function evaluate(answerId) {
  if (evaluating.value[answerId]) return
  evaluating.value[answerId] = true
  try {
    replaceAnswer(await api.evaluate(answerId))
  } catch (e) {
    if (alive) {
      error.value = '回答已保存。' + message(e)
      try { replaceAnswer(await api.answer(answerId)) } catch { /* polling will retry */ }
    }
  } finally {
    delete evaluating.value[answerId]
  }
}

function submit() {
  if (!draft.value.trim() || recording.value) return
  return operate('正在提交', async () => {
    await upload()
    const input = { ...draftInput(), text: draft.value.trim() }
    const fingerprint = JSON.stringify(input)
    if (request?.fingerprint !== fingerprint) request = { fingerprint, key: crypto.randomUUID() }
    const result = await api.submit(id, { ...input, requestKey: request.key })
    replaceAnswer(result)
    session.value = { ...session.value, phase: 'REVIEW', clockRunning: false }
    status.value = '回答已保存。'
    void evaluate(result.id)
    try { accept(await api.progress(id)) } catch (e) { if (alive) error.value = '回答已保存。' + message(e) }
  })
}

async function tick() {
  if (!alive || !session.value) return
  await save()
  const running = records.value.filter((a) => a.evaluationState === 'RUNNING' && !evaluating.value[a.id])
  await Promise.allSettled(running.map(async (answer) => replaceAnswer(await api.answer(answer.id))))
  if (!busy.value && !answering.value) {
    try {
      const result = await api.progress(id)
      if (alive && !busy.value) {
        session.value = { ...session.value, pausedMs: result.pausedMs, asrMs: result.asrMs, evaluationMs: result.evaluationMs }
      }
    } catch { /* keep the most recent saved times */ }
  }
}

async function refresh() {
  try {
    if (saving) await saving.catch(() => {})
    const result = await api.progress(id)
    if (!alive) return
    accept(result)
    error.value = ''
  } catch (e) {
    if (alive) error.value = message(e)
  }
}

onMounted(async () => {
  await refresh()
  if (!alive) return
  if (session.value?.mode && session.value.mode !== props.mode) {
    await router.replace(sessionPath(session.value.mode, id))
    return
  }
  void save()
  api.voiceStatus().then((result) => { if (alive) services.value = result }).catch(() => {})
  heartbeat = setInterval(tick, 4000)
  ticker = setInterval(() => {
    if (session.value?.clockRunning && !busy.value && !document.hidden) {
      clock.value = session.value.effectiveMs + Math.min(12000, performance.now() - sampledAt)
    }
  }, 250)
})

onBeforeUnmount(() => {
  alive = false
  clearInterval(ticker)
  clearInterval(heartbeat)
  clearTimeout(saveTimer)
  resetSpeech()
})
</script>

<template>
  <main :id="special ? 'practice' : 'interview'" class="page-shell training-app">
    <header class="page-head">
      <div class="page-head__inner">
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1>{{ special ? '专项作答' : '普通作答' }}</h1>
            </div>
            <p class="page-head__sub num">
              {{ special ? '专项训练' : '普通训练' }}<template v-if="session"> · 第 {{ session.roundNumber }} 轮</template>
            </p>
          </div>
          <div v-if="session" class="page-head__actions">
            <RouterLink class="session-tools__link" :to="special ? '/practice' : '/training'">返回选题</RouterLink>
            <ElDropdown v-if="session.state !== 'ENDED'" trigger="click" placement="bottom-end" :disabled="!!busy">
              <ElButton :disabled="!!busy">更多操作</ElButton>
              <template #dropdown>
                <ElDropdownMenu>
                  <ElDropdownItem v-if="active" :disabled="!!busy || recordPhase === 'permission'" @click="pause">
                    暂停并保存
                  </ElDropdownItem>
                  <ElDropdownItem :disabled="!!busy || recording" @click="transition('end')">结束训练</ElDropdownItem>
                </ElDropdownMenu>
              </template>
            </ElDropdown>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <div v-if="error" class="request-error">
        <ElAlert :title="error" type="error" :closable="false" show-icon />
        <ElButton v-if="!session" @click="refresh">重新加载</ElButton>
        <ElButton v-else-if="!recording && !busy" text @click="refresh">从服务器重新读取进度</ElButton>
      </div>

      <p v-if="!session && !error" class="muted">正在读取训练进度…</p>

      <template v-if="session">
        <section id="interviewLive" class="surface train-session-card">
          <div class="session-top-row">
            <div class="tags">
              <span class="tag no-dot mono">第 {{ session.position + 1 }} / {{ session.total }} 题</span>
              <span class="tag no-dot mono">有效作答 {{ duration(clock) }}</span>
              <span
                class="status-pill"
                :class="session.state === 'ENDED' ? 'good' : active ? 'brand' : 'neutral'"
              >
                {{ stateLabel(session.state) }}
              </span>
            </div>
            <span class="mono fine-print">
              {{ special ? '专项训练' : '普通训练' }} · 第 {{ session.roundNumber }} 轮
            </span>
          </div>

          <div class="session-progress-wrap">
            <ElProgress :percentage="Math.round((tally / session.total) * 100)" :show-text="false" />
            <span class="mono fine-print session-progress-note">已完成 {{ tally }} / {{ session.total }}</span>
          </div>

          <div class="train-question-box">
            <small class="train-question-box__kicker">{{ session.question.topic }} · {{ session.question.type }}</small>
            <h2>{{ session.question.title }}</h2>
            <p>{{ session.question.prompt }}</p>
          </div>

          <div class="tts-strip">
            <template v-if="services?.ttsConfigured">
              <ElButton :disabled="!!busy || recording" @click="speak">播报题目</ElButton>
              <span class="fine-print">语音播报已配置</span>
              <audio v-if="readUrl" controls :src="readUrl" aria-label="题目播报" />
            </template>
            <span v-else class="fine-print">{{ services ? '语音播报未配置' : '语音播报状态暂不可用' }}</span>
          </div>

          <template v-if="answering && session.state !== 'ENDED'">
            <div class="voice-panel">
              <h3>语音作答</h3>
              <VoiceRecorder
                ref="voice"
                :src="audioId ? audioPath(audioId) : undefined"
                :disabled="!active || !!busy"
                @recorded="onRecorded"
                @clear="clearAudio"
                @state="recordPhase = $event"
              />
              <p v-if="!services?.asrConfigured" class="fine-print voice-panel__hint">
                {{ services ? '语音识别未配置' : '语音识别状态暂不可用' }}。可回放后手动填写回答，提交时关联原始录音。
              </p>
              <p v-else-if="busy === '识别中'" class="fine-print voice-panel__hint">
                正在转写录音。长录音可能需要等待接近录音时长。
              </p>
            </div>

            <div class="field answer-field">
              <label for="answer-text">文字作答 / 确认语音转写</label>
              <ElInput
                id="answer-text"
                v-model="draft"
                type="textarea"
                :rows="4"
                :maxlength="8000"
                show-word-limit
                placeholder="先说核心结论，再补充依据、边界条件和异常处理"
                :disabled="!active || !!busy"
                @input="scheduleSave"
              />
              <details v-if="transcription" class="surface-sunken transcript-review">
                <summary>{{ transcription.text === transcription.rawText ? '查看转写结果' : '对照原文与术语纠错结果' }}</summary>
                <section v-for="item in transcriptOptions" :key="item.label">
                  <strong>{{ item.label }}</strong>
                  <p>{{ item.text }}</p>
                  <ElButton :disabled="!active || !!busy || recording || draft === item.text"
                    @click="useTranscript(item.text)">用{{ item.label }}替换草稿</ElButton>
                </section>
              </details>
            </div>
          </template>

          <div class="session-footer-row">
            <div class="actions">
              <ElButton
                v-if="active && answering"
                type="primary"
                :disabled="!!busy || recording || !draft.trim()"
                @click="submit"
              >
                提交本题回答
              </ElButton>
              <ElButton
                v-if="answering && session.state !== 'ENDED' && pendingAudio && !services?.asrConfigured"
                :disabled="!active || !!busy || recording"
                @click="saveAudio"
              >
                上传录音
              </ElButton>
              <ElButton
                v-if="answering && session.state !== 'ENDED' && services?.asrConfigured"
                :disabled="!active || !!busy || recording || (!pendingAudio && !audioId)"
                @click="transcribe"
              >
                识别 / 重试识别
              </ElButton>
              <ElButton
                v-if="active && !answering"
                :type="last ? 'primary' : undefined"
                :disabled="!!busy"
                @click="transition('redraft')"
              >
                重答本题
              </ElButton>
              <ElButton
                v-if="active && !answering && !last"
                type="primary"
                :disabled="!!busy"
                @click="transition('next')"
              >
                下一题
              </ElButton>
              <ElButton
                v-if="session.state === 'PAUSED'"
                type="primary"
                :disabled="!!busy"
                @click="transition('resume')"
              >
                继续训练
              </ElButton>
              <ElButton
                v-if="session.state === 'ENDED'"
                :tag="RouterLink"
                type="primary"
                :to="'/reports/' + id"
              >
                查看本场报告
              </ElButton>
            </div>

            <span class="mono fine-print">
              暂停 {{ duration(session.pausedMs) }} · 识别等待 {{ duration(session.asrMs) }} · 评价等待 {{ duration(session.evaluationMs) }}
            </span>
          </div>

          <p v-if="busy || status" class="session-status-line" role="status">{{ busy || status }}</p>
          <p v-if="draftError && active && answering" class="notice" role="alert">{{ draftError }}</p>
        </section>

        <section v-if="comparison" class="surface">
          <h2>前后回答对比</h2>
          <div class="comparison-grid">
            <div class="surface-sunken">
              <small class="mono fine-print">来源回答 · {{ session.sourceAnswer.questionTitle }}</small>
              <p>{{ session.sourceAnswer.text }}</p>
            </div>
            <div class="surface-sunken is-brand-tint">
              <small class="mono fine-print">复练回答 · {{ comparison.questionTitle }}</small>
              <p>{{ comparison.text }}</p>
            </div>
          </div>
        </section>

        <section v-if="records.length" class="surface session-feedback-panel">
          <h2>逐题反馈与作答记录</h2>
          <AnswerFeedback
            v-for="answer in records"
            :key="answer.id"
            :answer="answer"
            :evaluating="evaluating[answer.id]"
            @evaluate="evaluate"
          />
        </section>
      </template>
    </div>
  </main>
</template>

<style scoped>
.transcript-review { margin-top: 10px; padding: 12px; }
.transcript-review summary { cursor: pointer; }
.transcript-review section { margin-top: 12px; }
.transcript-review p { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
