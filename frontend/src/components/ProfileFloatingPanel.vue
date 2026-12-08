<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { useAuth } from '../stores/auth'
import { api, showError } from '../api'

const open = defineModel<boolean>({ required: true })
const auth = useAuth()
const busy = ref(false)
const form = ref<FormInstance>()

const fields = reactive({
  nickname: '',
  email: '',
  phone: '',
  school: '',
  major: '',
})
const baseline = ref('')

function syncFromUser() {
  fields.nickname = auth.user?.nickname || ''
  fields.email = auth.user?.email || ''
  fields.phone = auth.user?.phone || ''
  fields.school = auth.user?.school || ''
  fields.major = auth.user?.major || ''
  baseline.value = JSON.stringify(fields)
}

watch(
  () => [open.value, auth.user] as const,
  ([isOpen]) => {
    if (isOpen) syncFromUser()
  },
  { immediate: true },
)

const dirty = computed(() => JSON.stringify(fields) !== baseline.value)

const rules: FormRules = {
  nickname: [
    { required: true, whitespace: true, message: '请填写昵称', trigger: 'blur' },
    { max: 64, message: '最多64字', trigger: 'blur' },
  ],
  email: [{ type: 'email', message: '请输入有效邮箱', trigger: 'blur' }],
  phone: [{ pattern: /^[+0-9 ()-]{0,32}$/, message: '请输入有效电话（最多32位）', trigger: 'blur' }],
}

async function save() {
  if (!(await form.value?.validate().catch(() => false))) return
  busy.value = true
  try {
    auth.user = await api.profile({
      nickname: fields.nickname.trim(),
      email: fields.email || null,
      phone: fields.phone || null,
      school: fields.school || null,
      major: fields.major || null,
    })
    syncFromUser()
    ElMessage.success('个人资料已保存')
  } catch (e) {
    showError(e)
  } finally {
    busy.value = false
  }
}

function close() {
  if (!busy.value) open.value = false
}
</script>

<template>
  <Transition name="profile-float">
    <section
      v-if="open && auth.user"
      class="profile-float-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="profile-float-title"
    >
      <header class="profile-float__head">
        <div class="profile-float__identity">
          <span class="avatar profile-float__avatar">{{ auth.user.nickname.slice(0, 1) }}</span>
          <div>
            <h2 id="profile-float-title">个人资料</h2>
            <p class="mono profile-float__sub">
              {{ auth.user.account }} · {{ auth.user.role === 'ADMIN' ? '管理账户' : '学生账户' }}
            </p>
          </div>
        </div>
        <div class="profile-float__head-right">
          <span class="status-pill confirmed">账号正常</span>
          <button type="button" class="profile-float__close" aria-label="收起个人资料" @click="close">
            收起 ✕
          </button>
        </div>
      </header>

      <el-form
        ref="form"
        :model="fields"
        :rules="rules"
        :disabled="busy"
        label-position="top"
        size="large"
        class="profile-float__form"
        @submit.prevent="save"
      >
        <el-form-item label="昵称" prop="nickname">
          <el-input v-model="fields.nickname" maxlength="64" />
        </el-form-item>

        <div class="form-grid">
          <el-form-item label="邮箱（选填）" prop="email">
            <el-input v-model="fields.email" type="email" maxlength="254" />
          </el-form-item>
          <el-form-item label="电话（选填）" prop="phone">
            <el-input v-model="fields.phone" maxlength="32" />
          </el-form-item>
          <el-form-item label="学校（选填）">
            <el-input v-model="fields.school" maxlength="128" />
          </el-form-item>
          <el-form-item label="专业（选填）">
            <el-input v-model="fields.major" maxlength="128" />
          </el-form-item>
        </div>

        <div class="profile-float__footer">
          <p class="fine-print">
            {{ dirty ? '修改尚未保存，确认后点击保存。' : '资料已同步 · 角色由平台管理' }}
          </p>
          <div class="profile-float__actions">
            <el-button :disabled="busy" @click="close">收起</el-button>
            <el-button type="primary" native-type="submit" :disabled="!dirty || busy" :loading="busy">
              保存资料
            </el-button>
          </div>
        </div>
      </el-form>
    </section>
  </Transition>
</template>
