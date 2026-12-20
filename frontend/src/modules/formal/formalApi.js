import { moduleRequest } from '../../api'

export function createFormalApi() {
  const base = '/formal-interviews'
  const call = (path) => moduleRequest('GET', base + path)
  const post = (path, data, timeout = 30000) => moduleRequest('POST', base + path, data, { timeout })

  return {
    opening: (roleId, resumeId) => moduleRequest('GET', base + '/opening', undefined, { params: { roleId, resumeId } }),
    options: () => call('/options'),
    create: (roleId, resumeId, projectId) => post('', { roleId, resumeId, projectId }, 90000),
    get: (id) => call(`/${id}`),
    start: (id, turn) => post(`/${id}/turns/${turn}/start`),
    stop: (id, turn, finish) => post(`/${id}/turns/${turn}/stop?finish=${finish}`),
    upload(id, turn, blob, sent) {
      const form = new FormData()
      form.append('audio', blob, 'answer')
      return moduleRequest('POST', base + `/${id}/turns/${turn}/audio`, form, {
        timeout: 400000,
        onUploadProgress: e => { if (e.total && e.loaded >= e.total) sent?.() },
      })
    },
    retry: (id, turn) => post(`/${id}/turns/${turn}/retry`, undefined, 400000),
    skipFollowUp: (id, turn) => post(`/${id}/turns/${turn}/skip-follow-up`),
    end: (id, reason) => post(`/${id}/end`, { reason }),
    voiceStatus: () => moduleRequest('GET', '/voice/status'),
    speak: (text, voice, speechRate) => moduleRequest('POST', '/voice/speech', { text, voice, speechRate },
      { responseType: 'blob', timeout: 75000 }),
  }
}
