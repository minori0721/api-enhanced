class MemoryCache {
  constructor({ maxBytes = Infinity, maxEntries = Infinity, onRemove } = {}) {
    this.cache = new Map()
    this.bytes = 0
    this.maxBytes = maxBytes
    this.maxEntries = maxEntries
    this.onRemove = onRemove
  }

  get size() {
    return this.cache.size
  }

  add(key, value, time, timeoutCallback, bytes = 0) {
    this.delete(key)
    if (bytes > this.maxBytes || this.maxEntries < 1) return null
    while (this.bytes + bytes > this.maxBytes || this.size >= this.maxEntries) {
      this.delete(this.cache.keys().next().value)
    }

    // 创建新的缓存条目
    const entry = {
      value,
      bytes,
      timeoutCallback,
      expire: time + Date.now(),
      timeout: setTimeout(() => this.delete(key, true), time).unref(),
    }

    this.cache.set(key, entry)
    this.bytes += bytes

    return entry
  }

  delete(key, expired = false) {
    const entry = this.cache.get(key)
    if (entry) {
      clearTimeout(entry.timeout)
      this.cache.delete(key)
      this.bytes -= entry.bytes
      this.onRemove?.(key)
      if (expired) entry.timeoutCallback?.(entry.value, key)
    }
    return null
  }

  get(key) {
    const entry = this.cache.get(key)
    if (!entry) return null
    // Timer callbacks can be delayed while the instance is suspended or busy.
    if (Date.now() >= entry.expire) return this.delete(key, true)
    this.cache.delete(key)
    this.cache.set(key, entry)
    return entry
  }

  getValue(key) {
    return this.get(key)?.value
  }

  clear() {
    this.cache.forEach((entry) => clearTimeout(entry.timeout))
    this.cache.clear()
    this.bytes = 0
    return true
  }

  has(key) {
    return Boolean(this.get(key))
  }
}

module.exports = MemoryCache
