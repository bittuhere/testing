// Detect actual mobile devices rather than inferring from a narrow window or
// coarse pointer (both can also occur on desktop). Modern Chromium exposes the
// explicit mobile bit; the UA and iPadOS touch fallback cover Safari and older browsers.
export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false
  const mobileHint = navigator.userAgentData?.mobile
  if (typeof mobileHint === 'boolean') return mobileHint
  const ua = navigator.userAgent || ''
  return /Android|iPhone|iPad|iPod|Mobile|Tablet|IEMobile|Windows Phone|Silk/i.test(ua)
    || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1)
}

// Fullscreen works on both desktop and mobile; orientation locking is optional
// and should only be requested on mobile from the user's gesture.
export async function enterLandscapeMode(element, { lockOrientation = false } = {}) {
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
  if (!lockOrientation || !isMobileDevice()) return session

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
  // Only touch the orientation API if this session successfully acquired a
  // mobile orientation lock. Desktop fullscreen sessions must not lock/unlock it.
  if (session?.locked) {
    // While still fullscreen, best-effort restore the exact orientation active
    // before entry, then release our temporary lock. If fullscreen already ended,
    // the lock request may be rejected; unlock remains the fallback.
    if (session.previousOrientation && typeof orientation?.lock === 'function'
      && document.fullscreenElement === session.element) {
      try { await orientation.lock(session.previousOrientation) } catch { /* fall back to platform policy */ }
    }
    try { orientation?.unlock?.() } catch { /* not supported in some browsers */ }
  }
  if (session?.element && document.fullscreenElement === session.element && typeof document.exitFullscreen === 'function') {
    try { await document.exitFullscreen() } catch { /* browser may already have exited */ }
  }
}
