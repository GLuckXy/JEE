import { moduleRequest } from './api'

export async function loadProgress<T extends { sessionId: string }>(archive = false) {
  const runs = new Map<string, T>()
  for (let page = 1; ; page++) {
    const batch = await moduleRequest<T[]>('GET', '/reports/progress', undefined, { params: { page, archive } })
    for (const run of batch) runs.set(run.sessionId, run)
    if (batch.length < 100) return [...runs.values()]
  }
}
