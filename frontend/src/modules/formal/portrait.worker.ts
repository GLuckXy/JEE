import { FaceLandmarker } from '@mediapipe/tasks-vision'
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'
import binary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url'
import modelUrl from './face_landmarker.task?url'
import type { Features } from './portrait'

let model: FaceLandmarker
const local = (path: string) => new URL(path, self.location.origin).href

type Box = { x: number; y: number; w: number; h: number }
type Result = ReturnType<FaceLandmarker['detectForVideo']>

// The full frame in VIDEO mode is resized to a fixed square before face detection, so a face that
// only fills a small part of the frame (e.g. a webcam inset cropped out of a vertical clip) keeps
// dropping out on motion blur. Tracking the last face in a tight region of interest gives the
// detector a much larger face to lock on to.
let region: Box | null = null
let misses = 0

function bounds(result: Result): Box[] {
  return result.faceLandmarks.map(points => {
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    const x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys))
    return { x, y, w: Math.min(1, Math.max(...xs)) - x, h: Math.min(1, Math.max(...ys)) - y }
  })
}

function clamp(box: Box): Box {
  const x = Math.max(0, Math.min(1, box.x)), y = Math.max(0, Math.min(1, box.y))
  return { x, y, w: Math.min(1 - x, box.w), h: Math.min(1 - y, box.h) }
}
function focus(box: Box): Box {
  // Keep the face at roughly half of the tracked region so movement between samples stays inside.
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  const w = Math.min(1, Math.max(box.w * 1.9, 0.18)), h = Math.min(1, Math.max(box.h * 1.9, 0.24))
  return clamp({ x: cx - w / 2, y: cy - h / 2, w, h })
}
function widen(box: Box, factor: number): Box {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  const w = Math.min(1, box.w * factor), h = Math.min(1, box.h * factor)
  return clamp({ x: cx - w / 2, y: cy - h / 2, w, h })
}

async function detectBoxes(bitmap: ImageBitmap, time: number) {
  const W = bitmap.width, H = bitmap.height
  let source: ImageBitmap | CanvasImageSource = bitmap
  let crop: ImageBitmap | null = null
  let offset: Box = { x: 0, y: 0, w: 1, h: 1 }
  if (region) {
    const sx = Math.floor(region.x * W), sy = Math.floor(region.y * H)
    const sw = Math.min(W - sx, Math.ceil(region.w * W)), sh = Math.min(H - sy, Math.ceil(region.h * H))
    if (sw >= 24 && sh >= 24 && (sw < W || sh < H)) {
      // Upscale small regions a little so landmarks are estimated from a sharp, large face.
      const scale = Math.min(2, Math.max(1, 224 / Math.max(sw, sh)))
      try {
        crop = await createImageBitmap(bitmap, sx, sy, sw, sh, {
          resizeWidth: Math.round(sw * scale), resizeHeight: Math.round(sh * scale),
        })
        source = crop
        offset = { x: sx / W, y: sy / H, w: sw / W, h: sh / H }
      } catch { crop = null }
    }
  }
  try {
    const result = model.detectForVideo(source, time)
    const boxes = bounds(result).map(b => clamp({
      x: offset.x + b.x * offset.w, y: offset.y + b.y * offset.h, w: b.w * offset.w, h: b.h * offset.h,
    }))
    const categories = result.faceBlendshapes[0]?.categories
    const shapes = boxes.length === 1 && categories
      ? Object.fromEntries(categories.map(c => [c.categoryName, c.score]))
      : undefined
    return { boxes, shapes }
  } finally {
    crop?.close()
  }
}

function updateRegion(boxes: Box[]) {
  if (boxes.length) {
    misses = 0
    region = boxes.length === 1 ? focus(boxes[0]) : null
    return
  }
  misses++
  if (region && misses < 2) region = widen(region, 1.35)
  else region = null
}

function extract(result: Result): Features | null {
  if (result.faceLandmarks.length !== 1) return null
  const points = result.faceLandmarks[0]
  const left = points[33], right = points[263], nose = points[1]
  const width = right.x - left.x
  if (width < 0.09 || [left, right, nose, points[10], points[152]].some(
    p => p.x <= 0 || p.x >= 1 || p.y <= 0 || p.y >= 1)) return null
  const scores = Object.fromEntries(result.faceBlendshapes[0].categories.map(c => [c.categoryName, c.score]))
  const frame = {
    brow: scores.browInnerUp - (scores.browDownLeft + scores.browDownRight) / 2,
    eyes: (scores.eyeBlinkLeft + scores.eyeBlinkRight) / 2,
    mouth: (scores.mouthSmileLeft + scores.mouthSmileRight - scores.mouthFrownLeft - scores.mouthFrownRight) / 2,
    head: (nose.x - left.x) / width,
  }
  return Object.values(frame).every(Number.isFinite) ? frame : null
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      model = await FaceLandmarker.createFromOptions({
        wasmLoaderPath: local(loader), wasmBinaryPath: local(binary),
      }, {
        baseOptions: { modelAssetPath: local(modelUrl) },
        runningMode: 'VIDEO', outputFaceBlendshapes: true, numFaces: 2,
        minFaceDetectionConfidence: 0.3, minFacePresenceConfidence: 0.3, minTrackingConfidence: 0.3,
      })
      region = null
      misses = 0
      self.postMessage({ type: 'ready' })
    } else if (data.type === 'boxes') {
      if (data.reset) {
        region = null
        misses = 0
      }
      const { boxes, shapes } = await detectBoxes(data.bitmap, data.time)
      updateRegion(boxes)
      self.postMessage({ type: 'boxes', boxes, shapes })
    } else {
      const result = model.detectForVideo(data.bitmap, data.time)
      const frame = extract(result)
      const details = data.flow && frame ? {
        box: bounds(result)[0],
        shapes: Object.fromEntries(result.faceBlendshapes[0].categories.map(c => [c.categoryName, c.score])),
      } : undefined
      self.postMessage({ type: 'sample', frame, time: data.time, details })
    }
  } catch {
    self.postMessage({ type: 'unavailable' })
  } finally {
    data.bitmap?.close()
  }
}
