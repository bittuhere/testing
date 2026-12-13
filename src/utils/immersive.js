// Screen-orientation locking is reserved for handheld devices. Browser fullscreen
// remains a separate action, so callers can choose the behavior they need.
export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false
  const mobileHint = navigator.userAgentData?.mobile
  if (typeof mobileHint === 'boolean') return mobileHint
  const ua = navigator.userAgent || ''
  return /iPhone|iPad|iPod|Android|Mobile|Tablet|IEMobile|Windows Phone|Silk/i.test(ua)
    || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1)
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null
}

async function requestElementFullscreen(element) {
  const request = element.requestFullscreen || element.webkitRequestFullscreen || element.msRequestFullscreen
  if (typeof request !== 'function') throw new Error('Fullscreen is unavailable in this browser.')
  if (request === element.requestFullscreen) {
    try {
      await request.call(element, { navigationUI: 'hide' })
    } catch {
      // Older implementations may reject the options object while supporting
      // the standard no-argument request.
      await request.call(element)
    }
  } else {
    await request.call(element)
  }
}

/**
 * Enter mobile fullscreen, then request landscape. Desktop intentionally returns
 * without calling either API; Dino/Minecraft can remain playable in their page stage.
 */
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

  // Match the mobile gate before requesting fullscreen, not just before lock().
  if (!lockOrientation || !isMobileDevice()) return session
  if (!element) {
    session.fullscreenError = 'The game stage is not ready for fullscreen.'
    return session
  }

  try {
    if (fullscreenElement() !== element) await requestElementFullscreen(element)
    session.fullscreen = fullscreenElement() === element
  } catch {
    session.fullscreenError = 'Fullscreen was blocked. Check this browser’s site permissions and try again.'
    return session
  }
  if (!session.fullscreen) {
    session.fullscreenError = 'Fullscreen is unavailable in this browser.'
    return session
  }

  if (typeof orientation?.lock !== 'function') {
    session.orientationError = 'Automatic screen rotation is not supported here. Turn your device sideways for landscape play.'
    return session
  }
  try {
    await orientation.lock('landscape')
    session.locked = true
  } catch {
    session.orientationError = 'Automatic rotation is unavailable here. Turn your device sideways for landscape play.'
  }
  return session
}

/** Release only a mobile lock this session acquired, then exit its fullscreen stage. */
export async function exitLandscapeMode(session) {
  const orientation = window.screen?.orientation
  if (session?.locked) {
    if (session.previousOrientation && typeof orientation?.lock === 'function'
      && fullscreenElement() === session.element) {
      try { await orientation.lock(session.previousOrientation) } catch { /* best-effort restoration */ }
    }
    try { orientation?.unlock?.() } catch { /* unsupported in some browsers */ }
  }

  if (session?.element && fullscreenElement() === session.element) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen
    if (typeof exit === 'function') {
      try { await exit.call(document) } catch { /* browser may already have exited */ }
    }
  }
}
