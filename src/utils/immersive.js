// Fullscreen orientation is gesture-gated by browsers. Call enterLandscapeMode
// directly from a tap/click handler; unlock releases the browser lock so the
// device returns to its pre-fullscreen/native orientation when the user exits.
export async function enterLandscapeMode(element, { lockOrientation = true } = {}) {
  const orientation = window.screen?.orientation
  const session = {
    element,
    previousOrientation: orientation?.type || null,
    fullscreen: false,
    locked: false,
    fullscreenError: '',
    orientationError: '',
  }

  if (!element) {
    session.fullscreenError = 'The game stage is not ready for fullscreen.'
    return session
  }

  if (document.fullscreenElement !== element) {
    if (typeof element.requestFullscreen !== 'function') {
      session.fullscreenError = 'Fullscreen is unavailable in this browser. Rotate the device to landscape to continue.'
    } else {
      try {
        await element.requestFullscreen({ navigationUI: 'hide' })
      } catch {
        session.fullscreenError = 'Fullscreen was blocked. Rotate the device to landscape, or check this browser’s site permissions.'
      }
    }
  }
  session.fullscreen = document.fullscreenElement === element
  if (!lockOrientation) return session

  if (typeof orientation?.lock === 'function') {
    try {
      await orientation.lock('landscape')
      session.locked = true
    } catch {
      session.orientationError = 'Automatic rotation is unavailable here. Turn your device sideways for landscape play.'
    }
  } else {
    session.orientationError = 'Automatic screen rotation is not supported here. Turn your device sideways for landscape play.'
  }
  return session
}

export async function exitLandscapeMode(session) {
  const orientation = window.screen?.orientation
  // While the game is still fullscreen, ask for the exact orientation that was
  // active before entry; then release the temporary lock so the OS/browser can
  // resume its normal rotation policy. If the browser already exited fullscreen
  // (for example, via its own Escape UI), this request may be rejected and the
  // unlock below remains the best-effort restoration path.
  if (session?.locked && session.previousOrientation && typeof orientation?.lock === 'function'
    && document.fullscreenElement === session.element) {
    try { await orientation.lock(session.previousOrientation) } catch { /* fall back to the platform default */ }
  }
  try { orientation?.unlock?.() } catch { /* not supported in some browsers */ }
  if (session?.element && document.fullscreenElement === session.element && typeof document.exitFullscreen === 'function') {
    try { await document.exitFullscreen() } catch { /* browser may already have exited */ }
  }
}
