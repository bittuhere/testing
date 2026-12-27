// Per-room request tracking prevents an unrelated notification/card render from
// cancelling an active probe and leaving its spinner in the permanent state.
export function createRoomLivenessProbeManager({ fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = 6000 } = {}) {
  const inFlight = new Map()
  let disposed = false

  function probe(roomCodes, roomsAlive, setRoomsAlive, socketUrl) {
    // React StrictMode may replay mount effects after their cleanup in dev.
    if (disposed) disposed = false
    if (typeof fetchImpl !== 'function' || typeof setRoomsAlive !== 'function') return
    const codes = [...new Set((Array.isArray(roomCodes) ? roomCodes : []).map(String).filter(Boolean))].slice(0, 40)
    const missing = codes.filter((code) => roomsAlive?.[code] === undefined && !inFlight.has(code))
    if (!missing.length) return

    setRoomsAlive((current) => {
      const next = { ...current }
      let changed = false
      for (const code of missing) {
        if (next[code] === undefined) {
          next[code] = 'checking'
          changed = true
        }
      }
      return changed ? next : current
    })

    const base = String(socketUrl || '').replace(/\/+$/, '')
    for (const code of missing) {
      const controller = new AbortController()
      const request = { controller, timer: null }
      inFlight.set(code, request)
      request.timer = setTimeout(() => controller.abort(), timeoutMs)
      const publish = (value) => {
        if (disposed || inFlight.get(code) !== request) return
        setRoomsAlive((current) => ({ ...current, [code]: value }))
      }
      Promise.resolve()
        .then(() => fetchImpl(`${base}/room/${encodeURIComponent(code)}`, { signal: controller.signal }))
        .then(async (response) => {
          const payload = await response.json().catch(() => null)
          return payload?.exists === true ? true : payload?.exists === false ? false : 'unknown'
        })
        .then(publish)
        .catch(() => publish('unknown'))
        .finally(() => {
          clearTimeout(request.timer)
          if (inFlight.get(code) === request) inFlight.delete(code)
        })
    }
  }

  function dispose() {
    disposed = true
    for (const request of inFlight.values()) {
      clearTimeout(request.timer)
      request.controller.abort()
    }
    inFlight.clear()
  }

  return { probe, dispose, inFlight }
}
