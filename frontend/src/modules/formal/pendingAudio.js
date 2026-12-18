// Only store finished recordings. Never share keys between users or interview modes.
function recordingStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('mianxu-audio', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('pending')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('pending', mode)
        const result = run(tx.objectStore('pending'))
        tx.oncomplete = () => resolve(result.result)
        tx.onabort = () => reject(tx.error)
      } catch (error) { reject(error) }
      finally { db.close() }
    }
  })
}

export function saveRecording(key, { id, turnId, finish, blob }) {
  return recordingStore('readwrite', store => store.put({ id, turnId, finish, blob }, [key, id, turnId]))
}
export function restoreRecording(key, id, turnId) {
  return recordingStore('readonly', store => store.get([key, id, turnId]))
}
export function removeRecording(key, id, turnId) {
  return recordingStore('readwrite', store => store.delete([key, id, turnId])).catch(() => {})
}
