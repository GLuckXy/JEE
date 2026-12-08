<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAuth } from './stores/auth'
import { showError, TOKEN_KEY } from './api'
import ProfileFloatingPanel from './components/ProfileFloatingPanel.vue'

const auth = useAuth()
const route = useRoute()
const router = useRouter()
const ready = ref(false)
const startupError = ref(false)
const accountMenuOpen = ref(false)
const profileOpen = ref(false)
const accountAreaRef = ref<HTMLElement | null>(null)

type NavIconKey = 'resumes' | 'projects' | 'demos' | 'training' | 'formal' | 'growth' | 'archive' | 'reports' | 'users' | 'content'
type NavLink = { path: string; label: string; icon: NavIconKey }
type NavGroup = { title: string; items: NavLink[] }

const studentGroups: NavGroup[] = [
  {
    title: '准备',
    items: [
      { path: '/resumes', label: '我的简历', icon: 'resumes' },
      { path: '/projects', label: '项目资料', icon: 'projects' },
      { path: '/demos', label: '典型示范', icon: 'demos' },
    ],
  },
  {
    title: '训练',
    items: [
      { path: '/training', label: '模拟训练', icon: 'training' },
      { path: '/formal', label: '正式模拟', icon: 'formal' },
    ],
  },
  {
    title: '复盘',
    items: [
      { path: '/growth', label: '成长概览', icon: 'growth' },
      { path: '/archive', label: '我的累积', icon: 'archive' },
      { path: '/reports', label: '报告与历史', icon: 'reports' },
    ],
  },
]

const adminGroups: NavGroup[] = [
  {
    title: '后台管理',
    items: [
      { path: '/admin/users', label: '账号管理', icon: 'users' },
      { path: '/admin/content', label: '内容与规则', icon: 'content' },
    ],
  },
]

const isPublicAuth = computed(() => Boolean(route.meta.public))
const navGroups = computed(() => (auth.user?.role === 'ADMIN' ? adminGroups : studentGroups))

function isLinkActive(path: string) {
  return route.path === path || route.meta.navigationPath === path || route.path.startsWith(path + '/')
}

watch(
  () => route.query.profile,
  (flag) => {
    profileOpen.value = flag === '1'
  },
  { immediate: true },
)

watch(profileOpen, (isOpen) => {
  if (!auth.user || route.meta.public) return
  const currentFlag = route.query.profile === '1'
  if (isOpen === currentFlag) return
  const nextQuery = { ...route.query }
  if (isOpen) nextQuery.profile = '1'
  else delete nextQuery.profile
  void router.replace({ path: route.path, query: nextQuery })
})

function toggleAccountMenu() {
  accountMenuOpen.value = !accountMenuOpen.value
}

function toggleProfilePanel() {
  profileOpen.value = !profileOpen.value
  accountMenuOpen.value = false
}

function onDocumentPointerDown(event: MouseEvent) {
  if (!accountMenuOpen.value) return
  const target = event.target as Node | null
  if (target && accountAreaRef.value?.contains(target)) return
  accountMenuOpen.value = false
}

function onDocumentKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (accountMenuOpen.value) accountMenuOpen.value = false
    else if (profileOpen.value) profileOpen.value = false
  }
}

async function initialize() {
  startupError.value = false
  try {
    await auth.restore()
    ready.value = true
    if (auth.user && route.meta.public) {
      await router.replace(auth.user.role === 'ADMIN' ? '/admin/users' : '/resumes')
    }
  } catch (e) {
    if (!sessionStorage.getItem(TOKEN_KEY)) {
      auth.clear()
      ready.value = true
      await router.replace('/login')
    } else {
      startupError.value = true
      showError(e)
    }
  }
}

function expired() {
  auth.clear()
  accountMenuOpen.value = false
  profileOpen.value = false
  ElMessage.warning('登录已失效，请重新登录。')
  void router.replace('/login')
}

async function logout() {
  accountMenuOpen.value = false
  try {
    await ElMessageBox.confirm('退出当前账户？未保存的内容将不会保留。', '退出登录', {
      confirmButtonText: '退出',
      cancelButtonText: '取消',
    })
    profileOpen.value = false
    await auth.logout()
    await router.replace('/login')
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') showError(e)
  }
}

onMounted(() => {
  window.addEventListener('session-expired', expired)
  document.addEventListener('mousedown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeyDown)
  void initialize()
})

onBeforeUnmount(() => {
  window.removeEventListener('session-expired', expired)
  document.removeEventListener('mousedown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeyDown)
})
</script>

<template>
  <el-config-provider>
    <div v-if="!ready" class="startup">
      <div class="brand-lockup">
        <span class="brand-badge" aria-hidden="true">面</span>
        <span class="brand-title">面序</span>
      </div>
      <p>{{ startupError ? '暂时无法连接服务。' : '正在准备你的工作台…' }}</p>
      <el-button v-if="startupError" @click="initialize">重新连接</el-button>
    </div>

    <template v-else-if="isPublicAuth || !auth.user">
      <router-view v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" :key="String(route.name || route.path)" />
        </Transition>
      </router-view>
    </template>

    <div v-else class="app-shell">
      <aside class="app-sidebar">
        <div class="sidebar-top">
          <router-link
            :to="auth.user.role === 'ADMIN' ? '/admin/users' : '/resumes'"
            class="brand-lockup"
            aria-label="面序首页"
          >
            <span class="brand-badge" aria-hidden="true">面</span>
            <span class="brand-copy">
              <strong class="brand-title">面序</strong>
              <small class="brand-sub">{{ auth.user.role === 'ADMIN' ? '管理后台' : 'AI 模拟面试' }}</small>
            </span>
          </router-link>
          <span class="status-pill confirmed formal-focus-status" role="status">正式模拟进行中</span>
        </div>

        <nav class="main-links" aria-label="主导航">
          <div v-for="group in navGroups" :key="group.title" class="nav-group">
            <span class="nav-group__label mono" aria-hidden="true">{{ group.title }}</span>
            <router-link
              v-for="link in group.items"
              :key="link.path"
              :to="link.path"
              class="nav-item"
              :class="{ 'router-link-active': isLinkActive(link.path) }"
            >
              <span class="nav-icon" aria-hidden="true">
                <svg v-if="link.icon === 'resumes'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M5 2.75H10.75L13.75 5.75V14.25C13.75 14.8 13.3 15.25 12.75 15.25H5C4.45 15.25 4 14.8 4 14.25V3.75C4 3.2 4.45 2.75 5 2.75Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
                  <path d="M6.5 8.25H11.25M6.5 11.25H9.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                </svg>
                <svg v-else-if="link.icon === 'projects'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M2.75 5.25C2.75 4.7 3.2 4.25 3.75 4.25H7.1L8.5 5.75H14.25C14.8 5.75 15.25 6.2 15.25 6.75V13.25C15.25 13.8 14.8 14.25 14.25 14.25H3.75C3.2 14.25 2.75 13.8 2.75 13.25V5.25Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
                </svg>
                <svg v-else-if="link.icon === 'demos'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <rect x="3" y="3.25" width="12" height="11.5" rx="2" stroke="currentColor" stroke-width="1.5"/>
                  <path d="M3 7H15" stroke="currentColor" stroke-width="1.5"/>
                </svg>
                <svg v-else-if="link.icon === 'training'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M4.25 4V14M13.25 4.5L7.5 9L13.25 13.5V4.5Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <svg v-else-if="link.icon === 'formal'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <rect x="2.5" y="4.5" width="9.5" height="9" rx="2" stroke="currentColor" stroke-width="1.5"/>
                  <path d="M12 7.75L15.5 5.75V12.25L12 10.25" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
                </svg>
                <svg v-else-if="link.icon === 'growth'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M2.5 13.5L6.5 9.5L9.5 12L15.5 5.5M15.5 5.5H11.5M15.5 5.5V9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <svg v-else-if="link.icon === 'archive'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M4 4.5C4 3.67 4.67 3 5.5 3H12.5C13.33 3 14 3.67 14 4.5V15L9 11.85L4 15V4.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
                </svg>
                <svg v-else-if="link.icon === 'reports'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M3.5 14.25H14.5M6 11.75V8.5M9 11.75V5.25M12 11.75V9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                </svg>
                <svg v-else-if="link.icon === 'users'" width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="6.25" r="2.75" stroke="currentColor" stroke-width="1.5"/>
                  <path d="M3.75 14.5C4.5 12.2 6.5 11 9 11C11.5 11 13.5 12.2 14.25 14.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                </svg>
                <svg v-else width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <rect x="3.25" y="3.25" width="11.5" height="11.5" rx="2" stroke="currentColor" stroke-width="1.5"/>
                  <path d="M6.25 6.75H11.75M6.25 9.5H11.75M6.25 12.25H9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                </svg>
              </span>
              <span class="nav-label">{{ link.label }}</span>
            </router-link>
          </div>
        </nav>

        <div ref="accountAreaRef" class="sidebar-account">
          <Transition name="popover-fade">
            <div v-if="accountMenuOpen" class="account-popover" role="menu" aria-label="账户操作">
              <div class="account-popover__head">
                <div class="account-popover__row">
                  <strong>{{ auth.user.nickname }}</strong>
                  <span class="status-pill confirmed">正常</span>
                </div>
                <span class="mono account-popover__sub">
                  {{ auth.user.account }} · {{ auth.user.role === 'ADMIN' ? '管理账户' : '学生账户' }}
                </span>
              </div>
              <button
                type="button"
                role="menuitem"
                class="account-popover__item"
                :class="{ 'is-active': profileOpen }"
                @click="toggleProfilePanel"
              >
                <span>个人资料</span>
                <small aria-hidden="true">{{ profileOpen ? '收起 ›' : '展开 ›' }}</small>
              </button>
              <button
                type="button"
                role="menuitem"
                class="account-popover__item is-danger"
                @click="logout"
              >
                <span>退出登录</span>
              </button>
            </div>
          </Transition>

          <button
            type="button"
            class="user-menu"
            :class="{ 'is-active': accountMenuOpen || profileOpen }"
            :aria-expanded="accountMenuOpen"
            aria-haspopup="menu"
            :aria-label="'账户菜单：' + auth.user.nickname"
            @click="toggleAccountMenu"
          >
            <span class="avatar">{{ auth.user.nickname.slice(0, 1) }}</span>
            <span class="user-meta">
              <span class="user-name">{{ auth.user.nickname }}</span>
              <small class="user-role">{{ auth.user.role === 'ADMIN' ? '管理账户' : '学生账户' }}</small>
            </span>
            <span class="chevron" aria-hidden="true">⌄</span>
          </button>
        </div>
      </aside>

      <div class="workspace-column">
        <div class="workspace-content">
          <router-view v-slot="{ Component }">
            <Transition name="page" mode="out-in">
              <component :is="Component" :key="String(route.name || route.path)" />
            </Transition>
          </router-view>
        </div>
        <footer class="site-footer">面序 · 简历与项目资料仅对本人可见</footer>
      </div>

      <ProfileFloatingPanel v-model="profileOpen" />
    </div>
  </el-config-provider>
</template>
