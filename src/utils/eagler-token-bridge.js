const REQUEST_TYPE = 'arcade-hub:eagler-token-request'
const RESPONSE_TYPE = 'arcade-hub:eagler-token-response'
const MAX_REQUEST_ID_LENGTH = 100
const MAX_TOKEN_LENGTH = 10_000

function profileId(getProfileUid) {
  try { return String(getProfileUid?.() || '') } catch { return '' }
}

/** Reply only to the current same-origin Eagler iframe with a token for its current Arcade Hub user. */
export async function respondToEaglerTokenRequest(event, {
  frame,
  isCurrentFrame = () => true,
  origin,
  getProfileUid,
  getCurrentUser,
  firebaseConfigured,
  tokenTimeoutMs = 12_000,
}) {
  const data = event?.data
  if (!frame || !event.source || event.source !== frame.contentWindow || event.origin !== origin
    || data?.type !== REQUEST_TYPE || typeof data.requestId !== 'string'
    || !data.requestId || data.requestId.length > MAX_REQUEST_ID_LENGTH) return false

  let token = null
  const uid = profileId(getProfileUid)
  try {
    const user = getCurrentUser?.()
    if (firebaseConfigured && uid && user?.uid === uid && typeof user.getIdToken === 'function') {
      let timer = null
      let candidate = null
      try {
        candidate = await Promise.race([
          user.getIdToken(),
          new Promise((resolve) => { timer = setTimeout(() => resolve(null), tokenTimeoutMs) }),
        ])
      } finally {
        if (timer !== null) clearTimeout(timer)
      }
      const activeUser = getCurrentUser?.()
      if (typeof candidate === 'string' && candidate && candidate.length <= MAX_TOKEN_LENGTH
        && profileId(getProfileUid) === uid && activeUser?.uid === uid) {
        token = candidate
      }
    }
  } catch { /* If Firebase is unavailable, the native Eagler account stays signed out. */ }

  if (!isCurrentFrame() || frame.contentWindow !== event.source) return false
  try {
    event.source.postMessage({ type: RESPONSE_TYPE, requestId: data.requestId, token }, event.origin)
    return true
  } catch { return false }
}
