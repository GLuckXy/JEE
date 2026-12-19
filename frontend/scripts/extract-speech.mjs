// Run from train_speech.py to keep training and browser features identical.
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { sampleRate, speechFeatures, windowSamples } from '../src/modules/formal/speechFeatures.ts'

const [, , folder, cache] = process.argv
for (const name of JSON.parse(readFileSync(0, 'utf8'))) {
  const pcm = cache && join(cache, name + '.f32')
  const bytes = pcm && existsSync(pcm) ? readFileSync(pcm) : execFileSync('ffmpeg', [
    '-v', 'error', '-i', join(folder, name + '.flv'), '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', '-',
  ])
  const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const rows = []
  for (let end = sampleRate * 0.6; end <= samples.length; end += sampleRate * 0.24) {
    const frame = speechFeatures(samples.subarray(Math.max(0, end - windowSamples), end))
    if (frame) rows.push({ time: end / sampleRate, values: frame.features })
  }
  process.stdout.write(JSON.stringify({ name, rows }) + '\n')
}
