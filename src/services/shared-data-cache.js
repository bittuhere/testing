// Short-lived, in-memory read cache for small JSON-safe app data. The cache is
// intentionally never persisted to localStorage/IndexedDB and is used only for
// profile reads; credentials, auth tokens, private messages, receipts, push data,
// notification content, presence snapshots, and operator payloads stay uncached.
export const SHARED_DATA_CACHE_MAX_BYTES = 7 * 1024 * 1024
export const SHARED_DATA_CACHE_TTL_MS = 6_000

const NEVER_CACHE_PROFILE_KEYS = new Set([
  'email', 'password', 'apphash', 'credential', 'credentials', 'secret', 'secrets',
  'token', 'tokens', 'fcmtoken', 'fcmtokens', 'pushtoken', 'pushtokens', 'notificationtokens',
  'pushenabled', 'pushpreferences', 'pushsettings', 'notifications', 'readreceipt', 'readreceipts',
  'receipt', 'receipts', 'online', 'lastseen', 'presence', 'privatekey', 'operatorpayload',
  'admindata', 'operatordata', 'admindashboard', 'operatordashboard', 'directmessages', 'chatmessages',
])

/** Remove private, ephemeral, push, receipt, and operator payloads from profile cache entries. */
export function sanitizeProfileForSharedCache(profile) {
  const sanitize = (value) => {
    if (Array.isArray(value)) return value.map(sanitize)
    if (!value || typeof value !== 'object') return value
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return value
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !NEVER_CACHE_PROFILE_KEYS.has(key.toLowerCase().replace(/[_-]/gu, '')))
      .map(([key, child]) => [key, sanitize(child)]))
  }
  return sanitize(profile)
}

function cloneJson(value) {
  if (value === undefined) return undefined
  try { return JSON.parse(JSON.stringify(value)) }
  catch { return undefined }
}

function byteLength(text) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength
  return text.length * 2
}

export class BoundedFreshCache {
  constructor({ maxBytes = SHARED_DATA_CACHE_MAX_BYTES, ttlMs = SHARED_DATA_CACHE_TTL_MS, now = () => Date.now() } = {}) {
    this.maxBytes = Math.max(0, Number(maxBytes) || 0)
    this.ttlMs = Math.max(1, Number(ttlMs) || SHARED_DATA_CACHE_TTL_MS)
    this.now = now
    this.entries = new Map()
    this.inFlight = new Map()
    this.bytes = 0
  }

  _remove(key) {
    const entry = this.entries.get(key)
    if (!entry) return false
    this.entries.delete(key)
    this.bytes = Math.max(0, this.bytes - entry.bytes)
    return true
  }

  _expire(now = this.now()) {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this._remove(key)
    }
  }

  get(key) {
    const id = String(key)
    const entry = this.entries.get(id)
    if (!entry) return undefined
    if (entry.expiresAt <= this.now()) {
      this._remove(id)
      return undefined
    }
    this.entries.delete(id)
    this.entries.set(id, entry)
    return cloneJson(entry.value)
  }

  set(key, value) {
    const id = String(key)
    const serialized = JSON.stringify(value)
    if (serialized === undefined) return false
    const cost = byteLength(id) + byteLength(serialized)
    if (!Number.isFinite(cost) || cost > this.maxBytes || this.maxBytes === 0) {
      this._remove(id)
      return false
    }

    this._expire()
    this._remove(id)
    while (this.entries.size && this.bytes + cost > this.maxBytes) {
      this._remove(this.entries.keys().next().value)
    }
    this.entries.set(id, {
      value: JSON.parse(serialized),
      expiresAt: this.now() + this.ttlMs,
      bytes: cost,
    })
    this.bytes += cost
    return true
  }

  delete(key) { return this._remove(String(key)) }

  clear() {
    this.entries.clear()
    this.inFlight.clear()
    this.bytes = 0
  }

  async getOrLoad(key, loader) {
    const id = String(key)
    const cached = this.get(id)
    if (cached !== undefined) return cached
    if (this.inFlight.has(id)) return this.inFlight.get(id).then(cloneJson)

    const request = Promise.resolve()
      .then(loader)
      .then((value) => {
        if (value !== undefined) this.set(id, value)
        return cloneJson(value)
      })
      .finally(() => this.inFlight.delete(id))
    this.inFlight.set(id, request)
    return request
  }

  stats() {
    this._expire()
    return { entries: this.entries.size, inFlight: this.inFlight.size, bytes: this.bytes, maxBytes: this.maxBytes, ttlMs: this.ttlMs }
  }
}

// Shared by the imported data layer across React pages and async requests.
export const sharedDataCache = new BoundedFreshCache()
