import { ref, shallowRef } from 'vue'
import { analyseSpeech, type SpeechEstimate } from './speechEmotion'
import { sampleRate, windowSamples } from './speechFeatures'

export function useTestSpeech() {
  const state = ref<'off' | 'loading' | 'ready' | 'failed'>('off')
  const message = ref('')
  const estimate = shallowRef<SpeechEstimate>()
  let fileSamples: Float32Array | undefined
  let input: MediaStream | undefined
  let context: AudioContext | undefined
  let analyser: AnalyserNode | undefined
  let generation = 0
  let since = 0
  const buffer = new Float32Array(32768)

  function stop() {
    generation++
    input?.getTracks().forEach(track => track.stop())
    void context?.close().catch(() => {})
    input = context = analyser = fileSamples = undefined
    state.value = 'off'
    message.value = ''
    reset(0)
  }

  function reset(time: number) {
    since = time
    estimate.value = undefined
  }

  function fail(reason: string) {
    stop()
    state.value = 'failed'
    message.value = reason
  }

  async function loadFile(file: File, duration: number, start: number) {
    stop()
    // decodeAudioData holds the compressed file and the decoded audio in memory.
    if (file.size > 150 * 1024 ** 2 || !duration || duration > 1800) {
      return fail('音轨解析支持 150 MB、30 分钟以内的视频')
    }
    const current = generation
    state.value = 'loading'
    since = start
    try {
      const decoder = new OfflineAudioContext(1, 1, sampleRate)
      const bytes = await file.arrayBuffer()
      if (generation !== current) return
      const audio = await decoder.decodeAudioData(bytes)
      if (generation !== current) return
      const mono = new Float32Array(audio.length)
      for (let c = 0; c < audio.numberOfChannels; c++) {
        const samples = audio.getChannelData(c)
        for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / audio.numberOfChannels
      }
      fileSamples = mono
      state.value = 'ready'
    } catch {
      if (current === generation) fail('无音轨或浏览器无法解码')
    }
  }

  async function openMicrophone() {
    stop()
    const current = generation
    state.value = 'loading'
    try {
      context = new AudioContext({ sampleRate })
      await context.resume()
      if (current !== generation) return
      const stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true })
      if (current !== generation) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      input = stream
      input.getAudioTracks()[0].onended = () => {
        if (current === generation) fail('麦克风已断开')
      }
      analyser = context.createAnalyser()
      analyser.fftSize = buffer.length
      // Do not connect the microphone to speakers.
      context.createMediaStreamSource(stream).connect(analyser)
      state.value = 'ready'
    } catch {
      if (current === generation) fail('无法使用麦克风，请检查权限')
    }
  }

  function sample(time: number) {
    if (fileSamples) {
      const end = Math.round(time * sampleRate)
      return analyseSpeech(fileSamples.subarray(Math.max(Math.round(since * sampleRate), end - windowSamples), end))
    }
    if (analyser && context?.state === 'running' && !input?.getAudioTracks()[0]?.muted) {
      analyser.getFloatTimeDomainData(buffer)
      return analyseSpeech(buffer.subarray(buffer.length - windowSamples))
    }
  }

  return { state, message, estimate, stop, reset, loadFile, openMicrophone, sample }
}
