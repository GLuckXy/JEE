<script setup lang="ts">
defineProps<{ explanation: { principle: string; example: string; pitfall: string; practice: string } }>()
</script>

<template>
  <details class="question-explanation">
    <summary>知识点解析</summary>
    <p><strong>原理</strong>{{ explanation.principle }}</p>
    <p><strong>举例</strong>{{ explanation.example }}</p>
    <p><strong>常见误区</strong>{{ explanation.pitfall }}</p>
    <p><strong>想一想</strong>{{ explanation.practice }}</p>
  </details>
</template>

<style scoped>
.question-explanation { margin: 12px 0; line-height: 1.75; overflow-wrap: anywhere; }
summary { cursor: pointer; font-weight: 600; }
p { margin: 8px 0; }
strong { margin-right: .75em; }
</style>
