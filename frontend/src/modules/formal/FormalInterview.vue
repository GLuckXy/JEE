<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElAlert, ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElMessage, ElMessageBox, ElOption, ElSelect, ElSkeleton } from 'element-plus'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { TOKEN_KEY } from '../../api'
import { useAuth } from '../../stores/auth'
import { createFormalApi } from './formalApi.js'
import { saveRecording, restoreRecording, removeRecording } from './pendingAudio'
import { toPcmWav } from '../voice/wav.js'
import { usePortrait } from './usePortrait'

const route = useRoute()
const auth = useAuth()
const api = createFormalApi()
const deep = route.path === '/deep-dive'
const title = deep ? '项目深挖' : '正式模拟'
const storageKey = `${deep ? 'project-interview' : 'formal-interview'}.session.${auth.user?.id ?? ''}`
const options = ref(null)
const roleId = ref('')
const resumeId = ref('')
const projectId = ref('')
const availableProjects = computed(() => options.value?.projects.filter(p => p.resumeId === resumeId.value) ?? [])
watch(availableProjects, list => {
  if (deep && !list.some(p => p.id === projectId.value)) projectId.value = list[0]?.id || ''
})
const persisted = ref(false)
const uploadPhase = ref('')

const voiceStatus = ref(null)
const showSubtitle = ref(false)
const speechUrl = ref('')
const speechLoading = ref(false)
const speechError = ref('')
const speechNeedsPlay = ref(false)
const speechElement = ref(null)
const voiceProfiles = {
  balanced: { label: '自然专业', voice: 'xiaoyun', rate: 0 },
  gentle: { label: '温和鼓励', voice: 'xiaoyun', rate: -120 },
  direct: { label: '简洁直接', voice: 'xiaogang', rate: 80 },
}
const session = ref(null)
const error = ref('')
const busyAction = ref('')
const busyStartedAt = ref(0)
const checkingBusyState = ref(false)
const confirmingEnd = ref(false)
const busy = computed(() => Boolean(busyAction.value))
const busyElapsedSeconds = computed(() => {
  if (!busy.value || !busyStartedAt.value) return 0
  return Math.max(0, Math.floor((now.value - busyStartedAt.value) / 1000))
})
const canEscapeLongWait = computed(() => Boolean(
  busy.value && session.value?.id && ['submit', 'upload', 'retry'].includes(busyAction.value) && busyElapsedSeconds.value >= 45
))
const recording = ref(false)
const { experimental, enableFlow, video, camera, requesting, notice, calibrated, toggle: toggleCamera } =
  usePortrait(() => auth.user?.id, recording, () => stream, session)
const pending = ref(null)
const now = ref(Date.now())
const urgentAnnouncement = ref('')
const politeAnnouncement = ref('')
const micTesting = ref(false)
const micChecked = ref(false)
const micDeviceLabel = ref('')
const micTestError = ref('')
const audioLevel = ref(0)
const silentWarning = ref(false)
const settingsHeadingRef = ref(null)
const turnHeadingRef = ref(null)
const resultHeadingRef = ref(null)
let clockOffset = 0
let stream
let testStream
let recorder
let recordingReady = Promise.resolve()
let interval
let autoRefreshedTurnId = null
let audioContext
let analyser
let meterTimer
let silentSince = 0
let speechRevision = 0
let opening
let openingTimer
watch([roleId, resumeId, voiceStatus, session], () => {
  clearTimeout(openingTimer)
  if (deep || session.value || !voiceStatus.value?.ttsConfigured || !roleId.value || !resumeId.value) return
  opening = null
  const role = roleId.value
  const resume = resumeId.value
  openingTimer = setTimeout(async () => {
    const first = await api.opening(role, resume).catch(() => null)
    if (!first?.text || session.value || role !== roleId.value || resume !== resumeId.value) return
    const profile = voiceProfiles[first.style] || voiceProfiles.balanced
    opening = { ...first, audio: api.speak(first.text, profile.voice, profile.rate).catch(() => null) }
  }, 250)
})
onBeforeUnmount(() => { clearTimeout(openingTimer); opening = null })

const meterBars = [12, 22, 32, 42, 52, 62, 72, 82]

const endings = { COMPLETED: '本场正式模拟已完成', TIME_LIMIT: '本场模拟时间已到', EARLY_EXIT: '本场模拟已提前结束', INTERRUPTED: '本场模拟已标记中断' }
const endingBadges = {
  COMPLETED: { label: '顺利完成', tone: 'is-completed' },
  TIME_LIMIT: { label: '计时结束', tone: 'is-ended-warn' },
  EARLY_EXIT: { label: '提前结束', tone: 'is-ended-warn' },
  INTERRUPTED: { label: '技术中断', tone: 'is-ended-danger' },
}
const endingNotes = {
  COMPLETED: '本场回答已保存，可以前往报告查看表现与改进建议。',
  TIME_LIMIT: '整场有效作答时间已结束，已提交的回答均已保存。',
  EARLY_EXIT: '已提交的回答已保存并计入评估，未作答题目不计分。你可以随时回来继续打磨表达。',
  INTERRUPTED: '中断前已保存的回答均已保留并纳入报告，未完成题目不会影响已完成部分的记录。',
}
const remaining = computed(() => {
  if (session.value?.state !== 'RECORDING') return 0
  return Math.max(0, session.value.turn.deadlineAt - (now.value + clockOffset))
})
const totalRemaining = computed(() => {
  if (!session.value) return 0
  if (session.value.state !== 'RECORDING') return session.value.remainingMillis
  const elapsed = Math.max(0, now.value + clockOffset - session.value.serverTime)
  const available = session.value.turn.deadlineAt - session.value.serverTime
  return Math.max(0, session.value.remainingMillis - Math.min(elapsed, available))
})

const turnSeconds = computed(() => Math.ceil(remaining.value / 1000))
const isUrgent = computed(() => recording.value && turnSeconds.value > 0 && turnSeconds.value <= 10)
const uploadWaitSeconds = computed(() => {
  const current = session.value
  if (current?.state !== 'AWAITING_AUDIO' || !current.turn?.uploadBy) return 0
  return Math.max(0, Math.ceil((current.turn.uploadBy - (now.value + clockOffset)) / 1000))
})
const turnTimerDisplay = computed(() => {
  if (recording.value) {
    return { label: '本题剩余', value: String(turnSeconds.value), unit: ' 秒', idle: false }
  }
  if (busyAction.value === 'start') {
    return { label: '本题状态', value: '正在准备录音', unit: '', idle: true }
  }
  if (busy.value) {
    return { label: '本题状态', value: '已提交 · 处理中', unit: '', idle: true }
  }
  if (pending.value?.blob?.size) {
    return { label: '本题状态', value: '录音已暂存', unit: '', idle: true }
  }
  if (session.value?.state === 'PROCESSING') {
    return { label: '本题状态', value: '回答处理中', unit: '', idle: true }
  }
  if (isAudioLost.value) {
    return { label: '本题状态', value: '等待状态同步', unit: '', idle: true }
  }
  return { label: '本题状态', value: '准备作答', unit: '', idle: true }
})
const canRetryProcessing = computed(() => session.value?.state === 'PROCESSING')
const retryButtonLabel = computed(() => '重试处理')
const busyButtonLabel = computed(() => {
  switch (busyAction.value) {
    case 'start': return '正在准备录音…'
    case 'submit':
    case 'upload': return '正在提交并转写…'
    case 'retry': return '正在重新处理回答…'
    case 'refresh': return '正在同步状态…'
    case 'end': return '正在结束模拟…'
    default: return '正在处理…'
  }
})
const busyStatusMessage = computed(() => {
  const waitSuffix = busyElapsedSeconds.value >= 30 ? `（已等待 ${busyElapsedSeconds.value} 秒）` : ''
  switch (busyAction.value) {
    case 'start': return '正在开启麦克风并获取本题，请稍候…'
    case 'submit':
    case 'upload': return `${uploadPhase.value || '正在整理录音…'}${waitSuffix}`
    case 'retry': return `正在重新处理回答，请稍候…${waitSuffix}`
    case 'refresh': return '正在同步最新会话状态…'
    case 'end': return '正在结束本场模拟并保存记录…'
    default: return '正在处理，请稍候…'
  }
})
const isAudioLost = computed(() => Boolean(
  session.value && !recording.value && !busy.value && !pending.value?.blob?.size
  && ['RECORDING', 'AWAITING_AUDIO'].includes(session.value.state)
))
const primaryTurnAction = computed(() => {
  if (busy.value) return { label: busyButtonLabel.value, loading: true, disabled: false, run: () => {} }
  if (recording.value) return { label: '提交本题', loading: false, disabled: false, run: () => submitRecording() }
  if (session.value?.state === 'READY' && !pending.value) return { label: '开始录音', loading: false, disabled: false, run: startRecording }
  if (canRetryProcessing.value) return { label: retryButtonLabel.value, loading: false, disabled: false, run: retry }
  if (pending.value?.blob?.size) return { label: '重试上传录音', loading: false, disabled: false, run: retryUpload }
  if (isAudioLost.value && session.value.state === 'AWAITING_AUDIO' && !uploadWaitSeconds.value && session.value.remainingMillis > 0)
    return { label: '重新录制本题', loading: false, disabled: false, run: startRecording }
  if (isAudioLost.value) return { label: '刷新会话状态', loading: false, disabled: false, run: refresh }
  return null
})
const turnStatusNotice = computed(() => {
  if (recording.value) return null
  if (busy.value) return { tone: 'is-info', text: busyStatusMessage.value }
  if (pending.value?.blob?.size) return { tone: 'is-warning', text: persisted.value ? '录音已暂存到此浏览器。请重试上传，服务器确认后将清除本地副本。' : '录音只保留在本页，请勿刷新或关闭页面，请重试上传。' }
  if (session.value?.state === 'PROCESSING') return { tone: 'is-warning', text: '回答已保存，处理暂未完成。请点击下方按钮重试。' }
  if (isAudioLost.value) {
    const waitTip = uploadWaitSeconds.value > 0 ? `（约 ${uploadWaitSeconds.value} 秒后将自动同步）` : ''
    return {
      tone: 'is-danger',
      text: `当前浏览器没有可恢复的录音。同步后可重录本题${waitTip}，已用作答时间保留。也可选择技术中断。`,
    }
  }
  if (session.value?.state === 'READY' && !pending.value) {
    return { tone: 'is-info', text: '准备好后开始录音，系统会在报告中分析答题节奏。' }
  }
  return null
})
const hasActiveSession = computed(() => Boolean(session.value && session.value.state !== 'ENDED'))
const hasUnsavedAudio = computed(() => recording.value || Boolean(pending.value?.blob?.size && !persisted.value))
const shouldGuardLeave = computed(() => busy.value || hasUnsavedAudio.value || hasActiveSession.value)
const showRefreshOptions = computed(() =>
  !options.value || !options.value.asrReady || !options.value.modelReady
  || !options.value.roles.length || !options.value.resumes.length || Boolean(error.value)
)
const viewPhase = computed(() => {
  if (!session.value) return 'settings'
  return session.value.state === 'ENDED' ? 'ended' : 'turn'
})
const totalClock = computed(() => {
  const seconds = Math.ceil(totalRemaining.value / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
})
const selectedRole = computed(() => options.value?.roles?.find((role) => role.id === roleId.value) || null)
const activeRoleName = computed(() => {
  const targetRoleId = session.value?.roleId ?? roleId.value
  return options.value?.roles?.find((role) => role.id === targetRoleId)?.name || ''
})
const canRestartSameConfig = computed(() => Boolean(
  options.value?.asrReady && options.value?.modelReady && roleId.value && resumeId.value && (!deep || projectId.value) && !busy.value
))
const hasMoreMenuItems = computed(() => Boolean(
  session.value && (!recording.value || !pending.value)
))

function focusRegion(targetRef) {
  nextTick(() => {
    targetRef.value?.focus({ preventScroll: true })
  })
}

watch(() => session.value?.state, state => {
  document.documentElement.classList.toggle('is-focus', Boolean(state && state !== 'ENDED'))
})
watch(viewPhase, (next, prev) => {
  if (!prev || next === prev) return
  if (next === 'settings') focusRegion(settingsHeadingRef)
  else if (next === 'ended') focusRegion(resultHeadingRef)
  else focusRegion(turnHeadingRef)
})
watch(() => session.value?.turn?.id, (next, prev) => {
  urgentAnnouncement.value = ''
  if (prev && next && next !== prev) focusRegion(turnHeadingRef)
  resetSpeech()
  if (next && voiceStatus.value?.ttsConfigured) void speakQuestion()
})
watch(() => session.value?.turn?.text, (next, prev) => {
  if (next && !prev) {
    politeAnnouncement.value = '面试官提出了新问题。'
    focusRegion(turnHeadingRef)
  } else if (!next) {
    politeAnnouncement.value = ''
  }
})
watch(isUrgent, (urgent, prev) => {
  if (urgent && !prev) urgentAnnouncement.value = '本题剩余 10 秒内，到期将自动提交。'
  else if (!urgent) urgentAnnouncement.value = ''
})
watch([roleId, resumeId], () => {
  if (!session.value && error.value) error.value = ''
})
onBeforeUnmount(() => document.documentElement.classList.remove('is-focus'))

function sync(value) {
  now.value = Date.now()
  clockOffset = value.serverTime - now.value
  session.value = value
  if (value.resumeId) resumeId.value = value.resumeId
  if (value.state !== 'AWAITING_AUDIO' || value.turn?.id !== autoRefreshedTurnId) {
    if (value.state !== 'AWAITING_AUDIO') autoRefreshedTurnId = null
  }
  if (value.state === 'ENDED') {
    resetSpeech()
    sessionStorage.removeItem(storageKey)
    releaseMicrophone()
  } else {
    sessionStorage.setItem(storageKey, value.id)
  }
}

function resetSpeech() {
  speechRevision++
  speechElement.value?.pause()
  if (speechUrl.value) URL.revokeObjectURL(speechUrl.value)
  speechUrl.value = ''
  speechError.value = ''
  speechLoading.value = false
  speechNeedsPlay.value = false
}

async function speakQuestion() {
  const turn = session.value?.turn
  if (!turn?.text || session.value?.state !== 'READY' || !voiceStatus.value?.ttsConfigured) return
  if (speechLoading.value) return
  if (speechUrl.value && !speechError.value) {
    await playSpeech(speechRevision)
    return
  }
  resetSpeech()
  const revision = speechRevision
  const profile = voiceProfiles[session.value.interviewerStyle] || voiceProfiles.balanced
  speechLoading.value = true
  try {
    const cached = opening?.text === turn.text && opening.style === session.value.interviewerStyle ? opening.audio : null
    opening = null
    const blob = await cached || await api.speak(turn.text, profile.voice, profile.rate)
    if (revision !== speechRevision) return
    speechUrl.value = URL.createObjectURL(blob)
    await nextTick()
    if (revision !== speechRevision) return
    speechLoading.value = false
    await playSpeech(revision)
  } catch {
    if (revision === speechRevision) speechError.value = '语音暂时无法播放，可重试或查看文字问题。'
  } finally {
    if (revision === speechRevision) speechLoading.value = false
  }
}

async function playSpeech(revision) {
  const player = speechElement.value
  if (!player) return
  speechNeedsPlay.value = false
  player.currentTime = 0
  try {
    await player.play()
  } catch (failure) {
    if (revision !== speechRevision) return
    if (failure?.name === 'NotAllowedError') speechNeedsPlay.value = true
    else speechPlaybackFailed()
  }
}

function speechPlaybackFailed() {
  if (!speechUrl.value) return
  speechLoading.value = false
  speechNeedsPlay.value = false
  speechError.value = '音频无法播放，请重试播报或查看文字问题。'
}

async function perform(action, kind = 'busy') {
  if (busy.value) return
  busyAction.value = kind
  busyStartedAt.value = Date.now()
  error.value = ''
  try {
    await action()
  } catch (failure) {
    error.value = failure.message || '操作暂未完成，请稍后重试。'
  } finally {
    busyAction.value = ''
    busyStartedAt.value = 0
  }
}

async function checkLatestWhileBusy() {
  if (!session.value?.id || checkingBusyState.value) return
  checkingBusyState.value = true
  try {
    const prevState = session.value.state
    const prevTurnId = session.value.turn?.id
    const latest = await api.get(session.value.id)
    if (latest.state === 'ENDED' || latest.turn?.id !== prevTurnId || latest.state !== prevState) {
      if (latest.turn?.id !== prevTurnId || ['PROCESSING', 'ENDED'].includes(latest.state)) {
        pending.value = null
      }
      sync(latest)
      busyAction.value = ''
      busyStartedAt.value = 0
      ElMessage.success('已同步最新会话状态。')
    } else {
      ElMessage.info('服务器仍在处理中，请再稍候片刻。')
    }
  } catch {
    ElMessage.warning('暂未获取到最新状态，请稍后再试。')
  } finally {
    checkingBusyState.value = false
  }
}

function stopAudioMeter() {
  if (meterTimer) {
    clearInterval(meterTimer)
    meterTimer = undefined
  }
  if (audioContext) {
    audioContext.close().catch(() => {})
    audioContext = undefined
  }
  analyser = undefined
  audioLevel.value = 0
  silentWarning.value = false
  silentSince = 0
}

function startAudioMeter(mediaStream, mode = 'record') {
  stopAudioMeter()
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx || !mediaStream?.getAudioTracks().length) return
  try {
    audioContext = new AudioCtx()
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {})
    const source = audioContext.createMediaStreamSource(mediaStream)
    analyser = audioContext.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.65
    source.connect(analyser)
    const buffer = new Uint8Array(analyser.fftSize)
    silentSince = Date.now()
    meterTimer = setInterval(() => {
      if (!analyser) return
      analyser.getByteTimeDomainData(buffer)
      let sum = 0
      for (let i = 0; i < buffer.length; i += 1) {
        const sample = (buffer[i] - 128) / 128
        sum += sample * sample
      }
      const rms = Math.sqrt(sum / buffer.length)
      const level = Math.min(100, Math.round(rms * 340))
      audioLevel.value = level
      if (level >= 10) {
        if (mode === 'test') micChecked.value = true
        silentSince = Date.now()
        silentWarning.value = false
      } else if (mode === 'record' && recording.value && Date.now() - silentSince >= 3000) {
        silentWarning.value = true
      }
    }, 90)
  } catch {
    stopAudioMeter()
  }
}

function stopMicTest() {
  testStream?.getTracks().forEach((track) => track.stop())
  testStream = undefined
  micTesting.value = false
  if (!recording.value) stopAudioMeter()
}

async function toggleMicTest() {
  if (micTesting.value) {
    stopMicTest()
    return
  }
  micTestError.value = ''
  if (!navigator.mediaDevices?.getUserMedia) {
    micTestError.value = '当前浏览器无法调用麦克风，请改用最新版 Chrome 或 Edge，并通过本机地址或 HTTPS 访问。'
    return
  }
  try {
    testStream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const track = testStream.getAudioTracks()[0]
    micDeviceLabel.value = track?.label || '默认麦克风'
    micTesting.value = true
    startAudioMeter(testStream, 'test')
  } catch {
    micTestError.value = '无法开启麦克风。请在浏览器地址栏允许麦克风权限并检查设备连接后重试。'
  }
}

function releaseMicrophone() {
  stopAudioMeter()
  stream?.getTracks().forEach((track) => track.stop())
  stream = undefined
  recorder = undefined
  recording.value = false
}

async function microphone() {
  stopMicTest()
  if (stream?.getAudioTracks().some((track) => track.readyState === 'live')) return
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('当前浏览器环境无法录音。请改用最新版 Chrome 或 Edge，并通过本机地址或 HTTPS 访问。')
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const track = stream.getAudioTracks()[0]
    if (track?.label) micDeviceLabel.value = track.label
  } catch {
    throw new Error('无法开启麦克风。请在浏览器地址栏允许麦克风权限并检查设备连接后重试。')
  }
}

function loadOptions() {
  return perform(async () => {
    let optionsError = null
    let restoreError = null
    const saved = sessionStorage.getItem(storageKey)
    const restoreTask = (saved && !session.value)
      ? api.get(saved)
        .then(async recovered => {
          sync(recovered)
          if (!recovered.turn) return
          const turn = recovered.turn.id
          if (['RECORDING','AWAITING_AUDIO'].includes(recovered.state)) {
            const local = await restoreRecording(storageKey, saved, turn).catch(() => null)
            if (local?.blob?.size) {
              pending.value = local
              persisted.value = true
            }
          } else if (recovered.state === 'PROCESSING') await removeRecording(storageKey, saved, turn)
        })
        .catch((failure) => {
          if (failure.status === 404) sessionStorage.removeItem(storageKey)
          else restoreError = failure
        })
      : Promise.resolve()

    const optionsTask = api.options()
      .then((result) => {
        options.value = result
        if (!roleId.value || !result.roles.some((role) => role.id === roleId.value)) {
          roleId.value = result.roles[0]?.id || ''
        }
        const queryProject = result.projects.find((project) => project.id === route.query.projectId)
        if (queryProject && !resumeId.value) {
          if (deep) projectId.value = queryProject.id
          resumeId.value = queryProject.resumeId
        } else if (!resumeId.value || !result.resumes.some((resume) => resume.id === resumeId.value)) {
          resumeId.value = result.resumes.find(r => r.id === route.query.resumeId)?.id || (deep && result.projects[0]?.resumeId) || result.resumes[0]?.id || ''
        }
      })
      .catch((failure) => {
        optionsError = failure
      })

    await Promise.all([restoreTask, optionsTask])
    if (restoreError) throw restoreError
    if (optionsError && !session.value) throw optionsError
  }, 'load')
}

function create() {
  return perform(async () => {
    await microphone()
    try {
      const requestedProject = options.value?.projects.find((project) => project.id === projectId.value && project.resumeId === resumeId.value)
      if (deep && !requestedProject) throw new Error('请先选择要深挖的项目')
      sync(await api.create(roleId.value, resumeId.value, deep ? requestedProject.id : undefined))
    } finally {
      releaseMicrophone()
    }
  }, 'create')
}

function startRecording() {
  return perform(async () => {
    resetSpeech()
    await microphone()
    const { id, turn } = session.value
    let activeTurn = turn.id
    persisted.value = false
    uploadPhase.value = ''
    try {
      const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
      const mimeType = types.find((type) => MediaRecorder.isTypeSupported(type))
      if (!mimeType) throw new Error('当前浏览器不支持录音编码格式，请换用最新版 Chrome 或 Edge 后重试。')
      recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 })
      const chunks = []
      const activeRecorder = recorder
      let resolveRecordingReady
      const currentRecordingReady = new Promise((resolve) => { resolveRecordingReady = resolve })
      recordingReady = currentRecordingReady
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      recorder.onstop = async () => {
        try {
          const source = new Blob(chunks, { type: activeRecorder.mimeType || mimeType })
          const blob = await toPcmWav(source)
          pending.value = { id, turnId: activeTurn, blob, finish: pending.value?.finish ?? false }
          persisted.value = await saveRecording(storageKey, pending.value).then(() => true, () => false)
        } catch (failure) {
          error.value = failure.message || '录音转换失败。可以重录，或将本场标记为技术中断。'
        } finally {
          releaseMicrophone()
          resolveRecordingReady()
          if (recordingReady === currentRecordingReady) recordingReady = Promise.resolve()
        }
      }
      recorder.onerror = () => {
        error.value = '录音过程中设备异常中断。若已采集到音频可尝试提交，否则请刷新会话状态或标记技术中断。'
        recording.value = false
      }
      sync(await api.start(id, turn.id))
      activeTurn = session.value.turn?.id
      if (session.value.state !== 'RECORDING') {
        releaseMicrophone()
        return
      }
      recorder.start(250)
      recording.value = true
      startAudioMeter(stream, 'record')
    } catch (failure) {
      releaseMicrophone()
      throw failure
    }
  }, 'start')
}

async function uploadPending(stoppedOnServer = false) {
  if (!pending.value) return
  const { id, turnId, blob, finish } = pending.value
  if (!blob?.size) throw new Error('本次未采集到有效音频，请检查麦克风是否静音。约 30 秒后可刷新状态继续，或标记技术中断保存此前回答。')
  if (!stoppedOnServer) sync(await api.stop(id, turnId, finish))
  try {
    uploadPhase.value = '正在上传录音…'
    const value = await api.upload(id, turnId, blob, () => { uploadPhase.value = '录音已发送，正在转写并准备下一题…' })
    await removeRecording(storageKey, id, turnId)
    pending.value = null
    sync(value)
  } catch (failure) {
    const latest = await api.get(id).catch(() => null)
    if (latest) {
      if (latest.turn?.id !== turnId || latest.state === 'PROCESSING') {
        await removeRecording(storageKey, id, turnId)
        pending.value = null
      }
      sync(latest)
    }
    throw failure
  }
}

function submitRecording(finish = false) {
  return perform(async () => {
    if (!session.value || session.value.state === 'ENDED') return
    const { id, turn } = session.value
    const activeRecorder = recorder
    if (!activeRecorder || activeRecorder.state === 'inactive') {
      recording.value = false
      if (pending.value?.blob?.size) {
        pending.value = { ...pending.value, finish }
        await uploadPending(false)
        return
      }
      sync(await api.stop(id, turn.id, finish))
      throw new Error('录音已提前中断，未采集到可提交的音频。可刷新会话状态或标记技术中断。')
    }
    pending.value = { id, turnId: turn.id, blob: null, finish }
    const conversion = recordingReady
    activeRecorder.stop()
    recording.value = false
    const freeze = api.stop(id, turn.id, finish).then(sync)
    await Promise.all([conversion, freeze])
    await uploadPending(true)
  }, 'submit')
}

const refresh = () => perform(async () => sync(await api.get(session.value.id)), 'refresh')
const retry = () => perform(async () => sync(await api.retry(session.value.id, session.value.turn.id)), 'retry')
const retryUpload = () => perform(() => uploadPending(false), 'upload')

function end(reason) {
  if (!session.value || session.value.state === 'ENDED') return
  if (recording.value && reason === 'EARLY_EXIT') return submitRecording(true)
  return perform(async () => {
    const previous = pending.value
    sync(await api.end(session.value.id, reason))
    if (previous) await removeRecording(storageKey, previous.id, previous.turnId)
    pending.value = null
  }, 'end')
}

async function confirmEnd(reason) {
  if (busy.value || confirmingEnd.value || !session.value || session.value.state === 'ENDED') return
  const openedTurnId = session.value.turn?.id
  const isEarlyExit = reason === 'EARLY_EXIT'
  const title = isEarlyExit ? '提前结束模拟' : '标记技术中断'
  const message = isEarlyExit
    ? (recording.value
      ? '提前结束将停止并提交当前录音，随后直接结束本场正式模拟，未开始题目不计分。确认提前结束？'
      : '提前结束将立即结束本场正式模拟，已提交的回答会保留并生成报告，未作答题目不计分。确认提前结束？')
    : '标记技术中断将立即终止本场正式模拟，已成功保存的回答会保留并生成报告，当前未完成题目无法继续作答。确认标记技术中断？'
  confirmingEnd.value = true
  try {
    await ElMessageBox.confirm(message, title, {
      confirmButtonText: isEarlyExit ? '确认提前结束' : '确认标记中断',
      cancelButtonText: isEarlyExit ? '继续模拟' : '再试一次',
      type: 'warning',
      closeOnClickModal: false,
    })
  } catch {
    confirmingEnd.value = false
    if (recording.value && !busy.value && remaining.value === 0) void submitRecording()
    return
  }
  confirmingEnd.value = false
  if (busy.value || !session.value || session.value.state === 'ENDED') return
  if (openedTurnId && session.value.turn?.id && session.value.turn.id !== openedTurnId && isEarlyExit && recording.value) return
  await end(reason)
}

function returnToSettings() {
  resetSpeech()
  session.value = null
  error.value = ''
  pending.value = null
  autoRefreshedTurnId = null
}

function restartWithSameConfig() {
  const prevRoleId = session.value?.roleId ?? roleId.value
  const prevResumeId = session.value?.resumeId ?? resumeId.value
  returnToSettings()
  if (prevRoleId) roleId.value = prevRoleId
  if (prevResumeId) resumeId.value = prevResumeId
  if (canRestartSameConfig.value) void create()
}

function beforeUnload(event) {
  if (shouldGuardLeave.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

onBeforeRouteLeave(async () => {
  if (!sessionStorage.getItem(TOKEN_KEY) || (!session.value && busyAction.value === 'load')) return true
  if (busy.value) {
    ElMessage.warning('正在处理中，请等待当前操作完成后再离开。')
    return false
  }
  if (hasUnsavedAudio.value) {
    try {
      await ElMessageBox.confirm(
        '当前录音尚未上传，离开页面将永久丢失本题音频。确认仍要离开？',
        '离开正式模拟',
        { confirmButtonText: '仍要离开', cancelButtonText: '留在本页', type: 'warning', closeOnClickModal: false }
      )
      return true
    } catch {
      return false
    }
  }
  if (hasActiveSession.value) {
    try {
      await ElMessageBox.confirm(
        '当前正式模拟尚未结束，离开后可在返回本页时尝试恢复会话。确认暂时离开？',
        '离开正式模拟',
        { confirmButtonText: '暂时离开', cancelButtonText: '继续模拟', type: 'warning' }
      )
      return true
    } catch {
      return false
    }
  }
  return true
})

onMounted(() => {
  loadOptions()
  api.voiceStatus().then((result) => {
    voiceStatus.value = result
    if (result.ttsConfigured && session.value?.state === 'READY') void speakQuestion()
  }).catch(() => { voiceStatus.value = { ttsConfigured: false } })
  window.addEventListener('beforeunload', beforeUnload)
  interval = setInterval(() => {
    now.value = Date.now()
    if (recording.value && !busy.value && !confirmingEnd.value && remaining.value === 0) submitRecording()
    const current = session.value
    if (
      !busy.value
      && current?.state === 'AWAITING_AUDIO'
      && current.turn?.id
      && autoRefreshedTurnId !== current.turn.id
      && now.value + clockOffset > current.turn.uploadBy
    ) {
      autoRefreshedTurnId = current.turn.id
      refresh()
    }
  }, 200)
})

onUnmounted(() => {
  resetSpeech()
  clearInterval(interval)
  window.removeEventListener('beforeunload', beforeUnload)
  stopMicTest()
  releaseMicrophone()
})
</script>

<template>
  <main class="page-shell formal">
    <header v-if="!session" class="page-head">
      <div class="page-head__inner">
        <nav class="page-breadcrumbs" aria-label="面包屑">
          <span>训练</span>
          <span class="sep" aria-hidden="true">/</span>
          <span class="current">{{ title }}</span>
        </nav>
        <div class="page-head__row">
          <div class="page-head__main">
            <div class="page-head__title">
              <h1 ref="settingsHeadingRef" tabindex="-1">{{ deep ? title : '正式模拟面试' }}</h1>
            </div>
            <p class="page-head__sub">{{ deep ? '围绕一个项目，练习职责、技术选择、难点与验证。' : '围绕整份简历和目标岗位，结合教育、实习、技能与项目完成五组问答。' }}</p>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <template v-if="!session">
        <section class="surface formal-settings" aria-label="面试设置">
          <ElAlert v-if="error" class="formal-error" type="error" :title="error" closable show-icon @close="error = ''" />

          <div class="formal-blueprint" aria-label="模拟规则">
            <div class="formal-rule-item">
              <span class="formal-rule__kicker mono">01 · 单题限时</span>
              <p>每次作答限时 30 或 60 秒，到期自动提交</p>
            </div>
            <div class="formal-rule-item">
              <span class="formal-rule__kicker mono">02 · 整场时长</span>
              <p>整场有效作答最多 10 分钟，支持离场恢复</p>
            </div>
            <div class="formal-rule-item">
              <span class="formal-rule__kicker mono">03 · 考后复盘</span>
              <p>面试结束后可在报告中查看五维评分与答题节奏</p>
            </div>
          </div>

          <div v-if="!options && busyAction === 'load'" class="formal-settings__skeleton" role="status" aria-live="polite">
            <p class="formal-status is-info formal-settings__loading">正在加载目标岗位与已确认简历…</p>
            <ElSkeleton :rows="2" animated />
          </div>

          <div
            v-if="options && (!options.asrReady || !options.modelReady)"
            class="formal-readiness"
            role="alert"
          >
            <p class="formal-readiness__title">外部服务尚未就绪，暂无法开始正式模拟</p>
            <ul class="formal-readiness__list">
              <li v-if="!options.asrReady">语音转写服务尚未配置</li>
              <li v-if="!options.modelReady">项目提问服务尚未配置</li>
            </ul>
            <p class="formal-readiness__hint">请稍后再试，或联系管理员配置完成后点击“刷新选项”。</p>
          </div>

          <div v-if="options || busyAction !== 'load'" class="formal-choices">
            <div class="formal-field">
              <label for="formal-role-select">目标岗位</label>
              <ElSelect id="formal-role-select" v-model="roleId" aria-label="目标岗位" placeholder="选择目标岗位" :disabled="busy">
                <ElOption v-for="role in options?.roles" :key="role.id" :label="role.name" :value="role.id" />
              </ElSelect>
            </div>
            <div class="formal-field">
              <label for="formal-resume-select">已确认简历</label>
              <ElSelect id="formal-resume-select" v-model="resumeId" aria-label="已确认简历" placeholder="选择已确认简历" :disabled="busy">
                <ElOption v-for="resume in options?.resumes" :key="resume.id" :label="resume.label" :value="resume.id" />
              </ElSelect>
            </div>
          </div>

          <div v-if="deep" class="formal-role-skills">
            <label for="deep-project">深挖项目</label>
            <ElSelect id="deep-project" v-model="projectId" placeholder="选择项目" :disabled="busy">
              <ElOption v-for="item in availableProjects" :key="item.id" :label="item.name" :value="item.id" />
            </ElSelect>
            <p v-if="options && !availableProjects.length">此简历暂无项目，请更换简历或补充项目经历。</p>
          </div>
          <p v-if="voiceStatus && !voiceStatus.ttsConfigured" class="formal-empty-hint">语音播报暂未配置，将显示文字问题。</p>
          <div v-if="selectedRole?.skills?.length" class="formal-role-skills">
            <span class="formal-role-skills__label">岗位考察重点</span>
            <div class="tags">
              <span v-for="skill in selectedRole.skills.slice(0, 6)" :key="skill" class="formal-skill-chip">{{ skill }}</span>
            </div>
          </div>
          <p v-if="options && !options.roles.length" class="formal-empty-hint">
            当前暂无开放的模拟岗位，可先前往 <RouterLink to="/demos">典型示范</RouterLink> 或 <RouterLink to="/training">模拟训练</RouterLink> 熟悉题型。
          </p>
          <p v-if="options && !options.resumes.length" class="formal-empty-hint">
            请先在 <RouterLink to="/resumes">简历管理</RouterLink> 中确认一份简历。
          </p>

          <div class="formal-mic-check" :class="{ 'is-active': micTesting, 'is-ready': micChecked }">
            <div class="formal-mic-check__info">
              <div class="formal-mic-check__head">
                <span class="formal-mic-check__title">麦克风试音</span>
                <span v-if="micChecked" class="status-pill good">收音正常</span>
                <span v-else-if="micTesting" class="status-pill brand">监听中</span>
                <span v-if="micDeviceLabel" class="formal-mic-check__device mono">{{ micDeviceLabel }}</span>
              </div>
              <p class="formal-mic-check__desc">
                <template v-if="micTestError">{{ micTestError }}</template>
                <template v-else-if="micTesting && micChecked">已检测到清晰人声输入，可直接停止试音并开始模拟。</template>
                <template v-else-if="micTesting">请自然说一句话，确认下方音量条随声音跳动。</template>
                <template v-else-if="micChecked">已完成试音，开考时将直接使用当前设备录音。</template>
                <template v-else>建议先点击试音确认麦克风未静音，避免提交空音频。</template>
              </p>
            </div>
            <div class="formal-mic-check__controls">
              <div class="formal-meter" role="meter" aria-label="麦克风输入音量" :aria-valuenow="audioLevel" aria-valuemin="0" aria-valuemax="100">
                <span
                  v-for="threshold in meterBars"
                  :key="threshold"
                  class="formal-meter__bar"
                  :class="{ 'is-lit': (micTesting || recording) && audioLevel >= threshold }"
                />
              </div>
              <ElButton :disabled="busy" @click="toggleMicTest">
                {{ micTesting ? '停止试音' : (micChecked ? '重新试音' : '测试麦克风') }}
              </ElButton>
            </div>
          </div>

          <div v-if="!deep" class="formal-mic-check">
            <div class="formal-mic-check__info">
              <div class="formal-mic-check__head">
                <span class="formal-mic-check__title">人像分析 · 可选</span>
                <a class="inline-link" href="/assets/portrait-test.html" target="_blank" rel="noopener">打开表情识别测试 ↗</a>
              </div>
              <p class="formal-mic-check__desc">画面仅在浏览器处理，不保存或上传视频。逐题摘要只留在当前标签页，不影响评分。</p>
              <label class="flow-choice"><input type="checkbox" :checked="experimental" :disabled="requesting || busy"
                @change="enableFlow($event.target.checked)" />声画分析（实验性）</label>
              <p class="fine-print">开启后使用摄像头和答题麦克风，报告可查看逐题情绪流图和语音时间轴。仅供复盘，表情不计分。</p>
              <p v-if="notice" class="fine-print" role="status">{{ notice }}</p>
              <p v-else-if="camera" class="fine-print" role="status">
                {{ calibrated ? '已完成校准，可以开始模拟。' : '请自然说话约 10 秒进行校准，也可以直接开始，在作答时继续校准。' }}
              </p>
            </div>
            <video v-if="camera" ref="video" class="portrait-preview" aria-label="摄像头预览" autoplay muted playsinline />
            <ElButton @click="toggleCamera">{{ requesting ? '取消开启' : camera ? '关闭摄像头' : '开启摄像头' }}</ElButton>
          </div>

          <div class="formal-actions formal-actions--between">
            <div class="formal-actions__left">
              <ElButton
                type="primary"
                :loading="busyAction === 'create'"
                :disabled="(busy && busyAction !== 'create') || !roleId || !resumeId || (deep && !projectId) || !options?.asrReady || !options?.modelReady"
                @click="create"
              >
                {{ micChecked ? '开始' + title : '检查麦克风并开始' }}
              </ElButton>
              <ElButton v-if="showRefreshOptions" :loading="busyAction === 'load'" :disabled="busy" @click="loadOptions">刷新选项</ElButton>
            </div>
            <span v-if="options?.asrReady && options?.modelReady" class="formal-ready-note">
              语音转写与 AI 提问服务均已就绪{{ voiceStatus?.ttsConfigured ? ' · 语音播报已配置' : '' }}
            </span>
          </div>
        </section>

        <div class="note-callout formal-note">
          <span class="note-callout__badge">Note</span>
          <span>开考后将进入专注模式，逐题限时语音作答并自动分析答题节奏；如意外离场，返回本页可尝试恢复会话。</span>
        </div>
      </template>

      <section v-else-if="session.state === 'ENDED'" class="surface formal-result" aria-live="polite">
      <ElAlert v-if="error" class="formal-error" type="error" :title="error" closable show-icon @close="error = ''" />
      <span class="formal-result__badge" :class="endingBadges[session.endReason]?.tone">
        {{ endingBadges[session.endReason]?.label || '已结束' }}
      </span>
      <h1 ref="resultHeadingRef" tabindex="-1">{{ endings[session.endReason] }}</h1>
      <p v-if="endingNotes[session.endReason]" class="formal-result__note">{{ endingNotes[session.endReason] }}</p>
      <dl class="formal-result__summary">
        <div v-if="activeRoleName" class="formal-result__stat">
          <dt>目标岗位</dt>
          <dd>{{ activeRoleName }}</dd>
        </div>
      </dl>
      <div class="formal-actions">
        <RouterLink class="formal-report-link" :to="'/reports/' + session.id">查看五维评估报告</RouterLink>
        <ElButton v-if="canRestartSameConfig" @click="restartWithSameConfig">同配置再来一场</ElButton>
        <ElButton text @click="returnToSettings">返回面试设置</ElButton>
      </div>
    </section>

    <section v-else class="surface formal-turn" aria-label="当前问题">
      <ElAlert v-if="error" class="formal-error" type="error" :title="error" closable show-icon @close="error = ''" />
      <div v-if="activeRoleName" class="formal-context">
        <span v-if="activeRoleName" class="formal-context__item">{{ activeRoleName }}</span>
      </div>
      <div class="formal-progress">
        <div class="formal-progress__meta">
          <span class="muted">面试进行中</span>
          <label v-if="!deep" class="flow-choice"><input type="checkbox" :checked="experimental" :disabled="recording || requesting || busy"
            @change="enableFlow($event.target.checked)" />声画分析（实验性）</label>
          <ElButton v-if="!deep" text :disabled="!camera && !requesting && recording" @click="toggleCamera">
            {{ requesting ? '取消开启' : camera ? '关闭摄像头' : '开启摄像头' }}
          </ElButton>
        </div>
        <div v-if="hasMoreMenuItems" class="session-tools">
          <ElDropdown trigger="click" placement="bottom-end" :disabled="busy">
            <ElButton text :disabled="busy" class="formal-more-btn">
              更多操作
              <svg class="formal-more-btn__icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
            </ElButton>
            <template #dropdown>
              <ElDropdownMenu>
                <ElDropdownItem v-if="!recording" :disabled="busy" @click="refresh">刷新状态</ElDropdownItem>
                <ElDropdownItem v-if="!pending" :disabled="busy" @click="confirmEnd('EARLY_EXIT')">提前结束</ElDropdownItem>
                <ElDropdownItem v-if="!recording && session.state !== 'READY'" :disabled="busy" @click="confirmEnd('INTERRUPTED')">
                  标记技术中断
                </ElDropdownItem>
              </ElDropdownMenu>
            </template>
          </ElDropdown>
        </div>
      </div>
      <p v-if="notice" class="fine-print" role="status">{{ notice }}</p>
      <div class="portrait-layout">
        <div class="portrait-question">
          <h1 ref="turnHeadingRef" tabindex="-1" class="formal-question">
            {{ showSubtitle || !voiceStatus?.ttsConfigured || speechError ? session.turn.text : '请听面试官提问' }}
          </h1>
          <div class="formal-actions">
            <template v-if="voiceStatus?.ttsConfigured">
              <ElButton :loading="speechLoading" :disabled="recording || session.state !== 'READY'" @click="speakQuestion">重新播报</ElButton>
              <audio v-show="speechUrl" preload="auto" ref="speechElement" :src="speechUrl || undefined" controls aria-label="面试官提问录音" @play="speechNeedsPlay = false" @error="speechPlaybackFailed" />
              <span v-if="speechNeedsPlay" class="fine-print">浏览器阻止了自动播放，请点击播放器播放。</span>
            </template>
            <ElButton text @click="showSubtitle = !showSubtitle">{{ showSubtitle ? '隐藏文字' : '显示文字' }}</ElButton>
            <span v-if="speechError" role="alert" class="fine-print">{{ speechError }}</span>
          </div>
        </div>
        <video v-if="camera" ref="video" class="portrait-preview" aria-label="摄像头预览" autoplay muted playsinline />
      </div>
      <div class="formal-timer num" :class="{ 'is-recording': recording && !isUrgent, 'is-urgent': isUrgent }">
        <div class="formal-timer__primary">
          <span class="formal-timer__label">
            {{ turnTimerDisplay.label }}
            <span v-if="isUrgent" class="formal-timer__urgent-badge">剩余 10 秒内，到期将自动提交</span>
          </span>
          <strong class="formal-timer__seconds" :class="{ 'is-urgent': isUrgent, 'is-idle': turnTimerDisplay.idle }">
            {{ turnTimerDisplay.value }}<span v-if="turnTimerDisplay.unit" class="formal-timer__unit">{{ turnTimerDisplay.unit }}</span>
          </strong>
        </div>
        <div class="formal-timer__total">
          <span class="formal-timer__label">整场剩余</span>
          <span class="formal-timer__clock">{{ totalClock }}</span>
        </div>
      </div>

      <p class="visually-hidden" aria-live="assertive" aria-atomic="true">{{ urgentAnnouncement }}</p>
      <p class="visually-hidden" aria-live="polite" aria-atomic="true">{{ politeAnnouncement }}</p>

      <div class="formal-live-region" role="status" aria-live="polite" aria-atomic="true">
        <div v-if="recording" class="formal-recording" :class="{ 'is-silent': silentWarning }">
          <div class="formal-recording__row">
            <span class="formal-recording__main">
              <span class="formal-recording__dot" aria-hidden="true"></span>
              <span>录音中，作答完成后请点击“提交本题”；倒计时归零将自动提交。</span>
            </span>
            <div class="formal-meter" aria-hidden="true">
              <span
                v-for="threshold in meterBars"
                :key="threshold"
                class="formal-meter__bar"
                :class="{ 'is-lit': audioLevel >= threshold }"
              />
            </div>
          </div>
          <p v-if="silentWarning" class="formal-recording__silence">
            暂未检测到明显人声，请检查麦克风是否静音或输入设备是否正确。
          </p>
        </div>
        <p v-else-if="turnStatusNotice" class="formal-status" :class="turnStatusNotice.tone">
          {{ turnStatusNotice.text }}
        </p>
      </div>

      <div class="formal-actions">
        <ElButton
          v-if="primaryTurnAction"
          type="primary"
          :loading="primaryTurnAction.loading"
          :disabled="primaryTurnAction.disabled"
          @click="primaryTurnAction.run()"
        >
          {{ primaryTurnAction.label }}
        </ElButton>
        <ElButton v-if="canEscapeLongWait" :loading="checkingBusyState" @click="checkLatestWhileBusy">
          检查最新状态
        </ElButton>
        <ElButton v-if="!busy && isAudioLost" @click="confirmEnd('INTERRUPTED')">
          标记技术中断
        </ElButton>
      </div>
    </section>
    </div>
  </main>
</template>

<style scoped>
.flow-choice { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; cursor: pointer; }
.formal-progress__meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.portrait-layout { display: flex; align-items: flex-start; gap: 16px; }
.portrait-question { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.portrait-question audio { max-width: 100%; }
.portrait-preview {
  width: min(224px, 100%);
  aspect-ratio: 4 / 3;
  object-fit: contain;
  transform: scaleX(-1);
  border-radius: var(--r-md);
  background: var(--navy);
}
.portrait-layout video { margin-top: 16px; }
@media (max-width: 720px) {
  .portrait-layout { flex-direction: column; align-items: stretch; }
  .portrait-layout video { align-self: center; margin-top: 0; width: min(160px, 100%); }
}
</style>
