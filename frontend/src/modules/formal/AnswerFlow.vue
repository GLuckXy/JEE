<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Flow, Interval } from './portrait'

const emit = defineEmits<{listen:[ms:number]}>()
const props = defineProps<{ flow: Flow; pauses: Interval[]; recordingMs?: number }>()
const names = ['中性', '悲伤', '恐惧', '开心', '厌恶', '惊讶', '愤怒']
const colors = ['#a9c6f5','#b9a4e6','#7fd3bd','#ffd166','#f6a35c','#f78fb3','#e96b6b']
const duration = computed(() => Math.max(1, props.flow.duration, props.recordingMs ?? 0))
const cursor = ref(props.flow.points[0]?.[0] ?? 0)
function locate(ms:number) { cursor.value = Math.max(0,Math.min(ms,duration.value-1)) }
defineExpose({ locate })
const current = computed(() => props.flow.points.find(([t]) => t <= cursor.value && cursor.value < Math.min(t+500,props.flow.duration)))
const x = (t: number) => 1000 * t / duration.value
function bar(start: number, end: number, y: number, height: number) {
  return 'M'+x(start)+' '+y+'H'+x(Math.min(end,duration.value))+'v'+height+'H'+x(start)+'Z'
}
const paths = computed(() => {
  const bands = names.map(() => '')
  let voice = ''
  for (const [t, speaking, ...scores] of props.flow.points) {
    const end = Math.min(t + 500, props.flow.duration)
    let y = 100
    const total = scores.reduce((a,b)=>a+b,0) || 1
    scores.forEach((score,i) => {
      const h = 100 * score / total
      y -= h
      if (h > 0) bands[i] += bar(t,end,y,h)
    })
    if (speaking) voice += bar(t,end,106,8)
  }
  return { bands, voice }
})
function move(event: PointerEvent) {
  const rect = (event.currentTarget as SVGElement).getBoundingClientRect()
  cursor.value = Math.round(duration.value * Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)))
}
</script>
<template>
  <section class="flow" aria-label="逐题声画复盘">
    <strong>情绪流图 · 实验性</strong>
    <p v-if="!flow.points.some(point => point.length === 9)">没有足够的单人画面或模型尚未就绪，本题未生成曲线。</p>
    <template v-else>
      <p class="fine-print">每半秒汇总一次模型分数，空白处缺少有效画面。分数仅供复盘，不代表真实情绪，不参与评分。</p>
      <svg viewBox="0 0 1000 120" preserveAspectRatio="none" @pointermove="move" @pointerdown="move" role="img" aria-label="情绪分布与语音时间轴">
        <rect width="1000" height="100" fill="var(--bg-soft)" />
        <path v-for="(path,i) in paths.bands" :key="i" :fill="colors[i]" :d="path" />
        <rect width="1000" y="106" height="8" fill="var(--line-strong)" />
        <path :d="paths.voice" fill="#168077" />
        <path v-for="pause in pauses" :key="pause.startMs" :d="bar(pause.startMs,pause.endMs,106,8)" fill="#d88120" />
        <line :x1="x(cursor)" :x2="x(cursor)" y1="0" y2="116" stroke="currentColor" stroke-width="2" />
      </svg>
      <input v-model.number="cursor" type="range" min="0" :max="duration-1" step="1" aria-label="查看本题时间点" />
      <div class="axis"><span>0 秒</span><span>{{ flow.audio ? '绿色为检测到的发声' : '仅画面分析' }} · 橙色为录音长停顿</span><span>{{ (duration/1000).toFixed(1) }} 秒</span></div>
      <div class="legend">
        <el-button link type="primary" @click="emit('listen',cursor)">回听此处前后 5 秒</el-button>
        <b>{{ (cursor/1000).toFixed(1) }} 秒</b>
        <span v-for="(name,i) in names" :key="name"><i :style="{background:colors[i]}" />{{ name }} {{ current?.length === 9 ? (current[i+2]/10).toFixed(1)+'%' : '—' }}</span>
      </div>
    </template>
  </section>
</template>
<style scoped>
.flow { padding: 12px; background: var(--surface); border-radius: 10px; min-width: 0; }
svg, input { width: 100%; display: block; margin: 6px 0; cursor: crosshair; }
svg { height: 152px; shape-rendering: crispEdges; }
.axis, .legend { display:flex; flex-wrap:wrap; gap:6px 12px; font-size:12px; font-variant-numeric: tabular-nums; }
.axis { justify-content:space-between; color:var(--ink-2); margin-bottom:10px; }
i { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:4px; }
</style>
