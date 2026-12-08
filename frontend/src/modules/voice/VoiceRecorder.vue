<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElButton } from 'element-plus'
import PrivateAudio from '../../components/PrivateAudio.vue'
import { toPcmWav } from './wav.js'

const props = defineProps({ src: String, disabled: Boolean })
const emit = defineEmits(['recorded', 'clear', 'state'])
const phase = ref('idle')
const elapsed = ref(0)
const error = ref('')
const localUrl = ref('')
const playback = computed(() => localUrl.value || props.src)
let recorder
let stream
let stopping
let resolveStop
let timer
let startedAt
let disposed = false
const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
const waveHeights = [10, 16, 22, 14, 28, 18, 24, 15, 10]

const formattedClock = computed(() => {
  const sec = Math.floor(Math.max(0, elapsed.value) / 1000)
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
})

function setPhase(value) {
  phase.value = value
  emit('state', value)
}

function release() {
  clearInterval(timer)
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
}

function clearPreview() {
  if (localUrl.value) URL.revokeObjectURL(localUrl.value)
  localUrl.value = ''
  elapsed.value = 0
}

async function start() {
  if (phase.value !== 'idle' || props.disabled) return
  error.value = ''
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    error.value = '录音需要支持 MediaRecorder 的浏览器，请使用 localhost 或 HTTPS 打开。'
    return
  }
  const mimeType = formats.find((type) => MediaRecorder.isTypeSupported(type))
  if (!mimeType) {
    error.value = '当前浏览器没有可用的录音格式。'
    return
  }
  setPhase('permission')
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (disposed) {
      release()
      return
    }
    const current = new MediaRecorder(stream, { mimeType })
    const chunks = []
    current.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
    current.onerror = () => { error.value = '录音中断，将尝试保留已录片段。'; void stop() }
    current.onstop = async () => {
      release()
      recorder = null
      if (!disposed) {
        setPhase('stopping')
        elapsed.value = Math.max(0, performance.now() - startedAt)
        try {
          const source = new Blob(chunks, { type: current.mimeType || mimeType })
          const wav = await toPcmWav(source)
          const file = new File([wav], 'answer.wav', { type: 'audio/wav' })
          if (!disposed && file.size) {
            localUrl.value = URL.createObjectURL(file)
            emit('recorded', { file, durationMs: elapsed.value })
          } else if (!disposed) {
            error.value = '没有录到可用音频，请重录或使用文字作答。'
          }
        } catch (failure) {
          if (!disposed) error.value = failure.message || '录音转换失败，请重试。'
        } finally {
          if (!disposed) setPhase('idle')
        }
      }
      resolveStop?.()
      stopping = null
      resolveStop = null
    }
    current.start(250)
    recorder = current
    clearPreview()
    emit('clear')
    startedAt = performance.now()
    setPhase('recording')
    timer = setInterval(() => {
      elapsed.value = performance.now() - startedAt
      if (elapsed.value >= 600000) void stop()
    }, 250)
  } catch (e) {
    release()
    if (disposed) return
    error.value = e.name === 'NotAllowedError' || e.name === 'SecurityError'
      ? '麦克风权限被拒绝，请在浏览器站点设置中授权，或使用文字作答。'
      : '无法启用麦克风，请检查设备连接或使用文字作答。'
    setPhase('idle')
  }
}

function stop() {
  if (stopping) return stopping
  if (!recorder || recorder.state === 'inactive') return Promise.resolve()
  setPhase('stopping')
  stopping = new Promise((resolve) => { resolveStop = resolve })
  recorder.stop()
  return stopping
}

function discard() {
  clearPreview()
  error.value = ''
  emit('clear')
}

watch(() => props.src, (src) => {
  if (src && localUrl.value) {
    URL.revokeObjectURL(localUrl.value)
    localUrl.value = ''
  }
})

onBeforeUnmount(() => {
  disposed = true
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  release()
  clearPreview()
})

defineExpose({ stop })
</script>

<template>
  <div class="voice-recorder">
    <div class="voice-controls">
      <button
        type="button"
        class="voice-mic-btn"
        :class="{ 'is-recording': phase === 'recording' }"
        :disabled="disabled || (phase !== 'idle' && phase !== 'recording')"
        :aria-label="phase === 'recording' ? '结束录音' : (playback ? '重新录音' : '开始录音')"
        @click="phase === 'recording' ? stop() : start()"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect x="7" y="2.5" width="6" height="9.5" rx="3" stroke="currentColor" stroke-width="1.6" />
          <path d="M4.5 9.5C4.5 12.54 6.96 15 10 15C13.04 15 15.5 12.54 15.5 9.5M10 15V17.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </button>

      <div class="voice-wave" :class="{ 'is-active': phase === 'recording' }" aria-hidden="true">
        <span
          v-for="(h, idx) in waveHeights"
          :key="idx"
          :style="{ height: h + 'px', animationDelay: idx * 70 + 'ms' }"
        />
      </div>

      <span class="voice-status-text" aria-live="polite">
        {{
          { permission: '等待麦克风授权', recording: '录音中 · 点击圆钮结束', stopping: '正在保留录音片段' }[phase] ||
            (playback ? '录音可回放' : '点击圆钮开始语音作答')
        }}
      </span>

      <ElButton v-if="playback && phase === 'idle'" text size="small" :disabled="disabled" @click="start">
        重新录音
      </ElButton>
      <ElButton v-if="playback && phase === 'idle'" text type="danger" size="small" :disabled="disabled" @click="discard">
        移除录音
      </ElButton>

      <strong class="voice-clock mono">{{ formattedClock }}</strong>
    </div>

    <p v-if="error" role="alert" class="voice-error">{{ error }}</p>
    <audio v-if="localUrl" :src="localUrl" controls preload="metadata" aria-label="我的录音" class="voice-audio" />
    <PrivateAudio v-else-if="src" :path="src" label="我的录音" />
  </div>
</template>
