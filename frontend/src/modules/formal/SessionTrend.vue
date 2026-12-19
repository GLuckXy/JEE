<script setup lang="ts">
import { computed } from 'vue'
import { sessionRows, suggestions, type Mark, type ReviewAnswer } from './sessionReview'
const props = defineProps<{answers: ReviewAnswer[]; marks: Mark[]}>()
const emit = defineEmits<{jump:[id:string]}>()
const rows = computed(()=>sessionRows(props.answers,props.marks))
const tips = computed(()=>suggestions(rows.value))
const scored = computed(()=>rows.value.filter(r=>r.score != null))
const delta = computed(()=>scored.value.length > 1 ? scored.value[scored.value.length-1].score! - scored.value[0].score! : null)
</script>
<template>
  <section v-if="rows.some(r=>r.rhythm || r.score != null)" class="surface trend" aria-label="全场表现趋势">
    <h2>全场表现趋势</h2>
    <p v-if="delta != null">首末两次有效表达评分{{ delta === 0 ? '持平' : (delta > 0 ? '上升 ' : '下降 ') + Math.abs(delta) + ' 个百分点' }}</p>
    <p class="fine-print">按作答顺序排列。新版表达达成率按题组统计，追问并入主答。语音节奏按录音单独展示。缺少数据时显示横线。</p>
    <div class="grid title"><span>作答</span><span>表达达成率</span><span>语音节奏</span><span>长停顿</span></div>
    <button v-for="row in rows" :key="row.id" class="grid" @click="emit('jump',row.id)">
      <b>{{ row.index }}{{ row.followUp ? ' 追问' : '' }}</b>
      <span class="metric"><i :style="{width:(row.score ?? 0)+'%'}"/>{{ row.score == null ? '—' : row.score+'%' }}</span>
      <span class="metric pace"><i :style="{width:(row.rhythm?.score ?? 0)+'%'}"/>{{ row.rhythm?.score ?? '—' }}</span>
      <span>{{ row.rhythm ? row.rhythm.longPauses.length+' 次' : '—' }}</span>
    </button>
    <h3 v-if="tips.length">下一次怎么练</h3>
    <button class="tip" v-for="tip in tips" :key="tip.text" @click="emit('jump',tip.id)">{{ tip.text }} <b>查看作答 ↓</b></button>
  </section>
</template>
<style scoped>
.trend { padding: clamp(14px,3vw,28px); margin:16px 0; }
.grid { display:grid; grid-template-columns: 1fr 2fr 2fr 1fr; gap:8px; align-items:center; font-size:13px; padding:7px 0; }
button { display:block; width:100%; background:none; border:0; color:inherit; cursor:pointer; text-align:left; font:inherit; }
button.grid { display:grid; font-size:13px; }
button:hover { background:var(--bg-soft); }
.metric { position:relative; isolation:isolate; padding:4px; text-align:right; font-variant-numeric:tabular-nums; }
i { position:absolute; inset:0; background:#548af540; border-radius:4px; z-index:-1; }
.pace i { background:#17ad8738; }
.tip { padding:8px 0; line-height:1.65; font-size:14px; }
b { color:var(--brand-text); }
h3 { margin-top:18px; }
</style>
