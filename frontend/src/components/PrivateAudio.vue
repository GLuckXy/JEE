<script setup lang="ts">
import {nextTick, onBeforeUnmount, ref, watch} from 'vue'
import {moduleRequest} from '../api'

const props = defineProps<{path:string; label?:string}>()
const url = ref(''), loading = ref(false), error = ref('')
const player = ref<HTMLAudioElement>()
let stopAt: number | undefined
let revision = 0

function clear() {
  revision++
  stopAt = undefined
  player.value?.pause()
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = ''
  error.value = ''
  loading.value = false
}
async function playRange(startMs: number, endMs: number) {
  if (loading.value) return
  if (!url.value) await load()
  await nextTick()
  const audio = player.value
  if (!audio) return
  error.value = ''
  stopAt = endMs / 1000
  audio.currentTime = Math.max(0, startMs / 1000)
  try { await audio.play() } catch {
    if (audio === player.value) error.value = '请点击播放器继续回听。'
  }
}
function checkRange() {
  if (player.value && stopAt != null && player.value.currentTime >= stopAt) {
    stopAt = undefined
    player.value.pause()
  }
}
defineExpose({ playRange })

async function load() {
  const current = ++revision
  loading.value = true
  error.value = ''
  try {
    const blob = await moduleRequest<Blob>('GET', props.path, undefined, {responseType:'blob'})
    if (current === revision) url.value = URL.createObjectURL(blob)
  } catch (failure) {
    if (current === revision) error.value = failure instanceof Error ? failure.message : '暂时无法读取录音'
  } finally {
    if (current === revision) loading.value = false
  }
}
watch(() => props.path, clear)
onBeforeUnmount(clear)
</script>

<template>
  <div>
    <audio v-if="url" ref="player" :src="url" :aria-label="label || '私有录音'" controls preload="metadata"
      @timeupdate="checkRange" @ended="stopAt = undefined" />
    <el-button v-else size="small" :loading="loading" @click="load">加载原始录音</el-button>
    <p v-if="error" role="alert" class="fine-print">{{error}}</p>
  </div>
</template>

<style scoped>
audio { display:block; max-width:100%; }
</style>
