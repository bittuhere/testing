const STARTUP_FAILURE = /could not start game|textures and sounds are missing/i

/** Read the readiness markers exposed by the bundled Eaglercraft 26.4 page. */
export function inspectEaglerReadiness(frameDocument) {
  if (!frameDocument || typeof frameDocument.getElementById !== 'function') {
    return { state: 'frame-error', status: '' }
  }
  const stage = frameDocument.getElementById('ef-stage')
  if (!stage) return { state: 'frame-error', status: '' }

  const statusTitle = frameDocument.getElementById('ef-status-title')?.textContent?.trim() || ''
  const status = frameDocument.getElementById('ef-status-sub')?.textContent?.trim() || ''
  if (STARTUP_FAILURE.test(statusTitle)) return { state: 'error', status }
  if (stage.dataset?.efReady === 'true') return { state: 'ready', status }
  return { state: 'loading', status }
}
