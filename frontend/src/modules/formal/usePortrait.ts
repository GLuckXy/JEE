import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { createCalibration, createObservation, readReview, reviewKey, writeReview } from './portrait'

export function usePortrait(user: () => string | undefined, recording: Ref<boolean>,
                            microphone: () => MediaStream, session: Ref<{ id: string; state: string; turn?: { id: string } } | null>) {
  const experimental = ref(false)
  let module: typeof import('./answerFlow') | undefined
  let flow: ReturnType<typeof import('./answerFlow').startFlow> | undefined
  let automaticCamera = false
  function beginFlow() {
    if (flow || !turn || !module || !experimental.value || failed) return
    try { flow = module.startFlow(microphone()) } catch { notice.value = '声画分析暂不可用，录音不受影响。' }
  }
  async function enableFlow(enabled: boolean) {
    if (recording.value) return
    experimental.value = enabled
    if (!enabled) {
      if (automaticCamera) close()
      return
    }
    automaticCamera = !camera.value
    if (automaticCamera) await toggle()
    if (!camera.value || !experimental.value) return
    const generation = version
    try {
      module = await import('./answerFlow')
      if (generation !== version || !experimental.value) return
      beginFlow()
      await module.prepareFlow()
    } catch {
      if (generation !== version || !experimental.value) return
      if (automaticCamera) close()
      experimental.value = false
      notice.value = '声画模型加载失败，仍可正常录音和进行基础人像分析。'
    }
  }
  const video = ref<HTMLVideoElement>()
  const camera = shallowRef<MediaStream>()
  const requesting = ref(false)
  const notice = ref('')
  const calibrated = ref(false)
  let version = 0
  let calibration = createCalibration()
  let worker: Worker | undefined
  let timer: number | undefined
  let inFlight = false, failed = false
  let lastTime = -1
  let turn: { key: string; start: number; observation: ReturnType<typeof createObservation> } | undefined

  function stopModel() {
    window.clearInterval(timer)
    worker?.terminate()
    worker = undefined
    inFlight = false
  }

  function unavailable() {
    stopModel()
    failed = true
    notice.value = '本地分析暂不可用，仍可预览画面和录音作答。'
  }

  function finish() {
    if (!turn) return
    const { key, observation, start } = turn
    const timeline = flow?.finish(Math.round(performance.now() - start))
    flow = undefined
    turn = undefined
    if (user() && !writeReview(key, { ...readReview(key), flow: timeline, portrait: observation.result(failed) })) {
      notice.value = '当前标签页无法保存人像摘要，录音提交不受影响。'
    }
  }

  function close() {
    automaticCamera = false
    experimental.value = false
    version++
    requesting.value = false
    finish()
    stopModel()
    if (video.value) video.value.srcObject = null
    camera.value?.getTracks().forEach(track => track.stop())
    camera.value = undefined
    calibrated.value = failed = false
    lastTime = -1
    calibration = createCalibration()
    notice.value = ''
  }

  async function sample() {
    const target = worker, element = video.value
    if (!target || inFlight || !element || element.readyState < 2 ||
        (!turn && (calibrated.value || session.value)) || element.currentTime === lastTime) return
    inFlight = true
    lastTime = element.currentTime
    const time = performance.now()
    try {
      const bitmap = await createImageBitmap(element)
      if (worker !== target) { bitmap.close(); return }
      if (turn && time >= turn.start) flow?.capture(bitmap, Math.round(time - turn.start))
      target.postMessage({ type: 'frame', bitmap, time, flow: !!flow }, [bitmap])
    } catch {
      if (worker === target) unavailable()
    }
  }

  function startModel() {
    try {
      const current = new Worker(new URL('./portrait.worker.ts', import.meta.url), { type: 'module' })
      worker = current
      current.onerror = () => { if (worker === current) unavailable() }
      current.onmessage = async ({ data }) => {
        if (worker !== current) return
        if (data.type === 'unavailable') return unavailable()
        if (data.type === 'ready') {
          timer = window.setInterval(sample, 100)
          return
        }
        if (turn && data.time >= turn.start) {
          const ms = Math.round(data.time - turn.start)
          turn.observation.sample(ms, data.frame)
          try { await flow?.analyse(ms, data.details) } catch { /* Drop a failed frame only. */ }
        } else if (!session.value && data.frame) calibration.collect(data.frame)
        if (worker !== current) return
        inFlight = false
        calibrated.value = calibration.ready
      }
      current.postMessage({ type: 'init' })
    } catch { unavailable() }
  }

  async function toggle() {
    if (camera.value || requesting.value) return close()
    const current = ++version
    requesting.value = true
    notice.value = ''
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
      if (current !== version) { stream.getTracks().forEach(track => track.stop()); return }
      camera.value = stream
      stream.getVideoTracks()[0].onended = () => {
        if (current !== version) return
        close()
        notice.value = '摄像头已断开，可继续语音作答。'
      }
      startModel()
    } catch {
      if (current === version) {
        close()
        notice.value = '无法开启摄像头，请检查设备和浏览器权限。仍可语音作答。'
      }
    } finally {
      if (current === version) requesting.value = false
    }
  }

  watch([video, camera], ([element, stream]) => {
    if (element) element.srcObject = stream ?? null
  }, { flush: 'post' })
  watch(recording, active => {
    if (!active) return finish()
    const owner = user(), room = session.value
    if (camera.value && owner && room?.turn) {
      turn = { key: reviewKey(owner, room.id, room.turn.id), start: performance.now(),
        observation: createObservation(calibration) }
      beginFlow()
    }
  }, { flush: 'sync' })
  watch(() => session.value?.state, state => { if (state === 'ENDED') close() }, { flush: 'sync' })
  watch(user, () => { turn = undefined; flow?.finish(0); flow = undefined; close() }, { flush: 'sync' })
  window.addEventListener('pagehide', close)
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', close)
    close()
  })
  return { experimental, enableFlow, video, camera, requesting, notice, calibrated, toggle }
}
