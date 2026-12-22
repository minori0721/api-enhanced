// One bounded queue per provider per warm function instance. No user data or
// playable URL is cached here, and an outage never blocks unrelated providers.
const transient = new Set([
  'ETIMEDOUT',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
])

function classify(error) {
  const status = error?.response?.status
  if (status === 429) return 'rate_limited'
  if (
    status === 504 ||
    error?.name === 'TimeoutError' ||
    ['ETIMEDOUT', 'ECONNABORTED', 'UND_ERR_CONNECT_TIMEOUT'].includes(
      error?.code,
    )
  )
    return 'timeout'
  if (status >= 500 || transient.has(error?.code)) return 'unavailable'
  return 'source_error'
}

function createGuard({
  limit,
  maxQueue = 512,
  waitMs = 4200,
  cooldown = 15000,
  now = Date.now,
}) {
  const queue = new Set()
  let active = 0,
    failures = 0,
    retryAt = 0,
    probing = false,
    generation = 0

  function pump() {
    while (queue.size) {
      const item = queue.values().next().value
      const blocked = probing || now() < retryAt
      if (!blocked && active >= limit) return
      queue.delete(item)
      clearTimeout(item.timer)
      if (blocked || now() >= item.deadline) {
        item.finish({ reason: blocked ? 'circuit_open' : 'busy' })
        continue
      }
      const probe = retryAt !== 0
      if (probe) probing = true
      active++
      execute(item, generation, probe)
    }
  }

  async function execute(item, epoch, probe) {
    const controller = new AbortController()
    let finished = false
    function settle(result) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      if (epoch === generation) {
        probing = false
        const reason = result.reason
        // A missing song, a 4xx other than 429 or a library-specific miss
        // is not evidence of an outage.
        if (
          reason === 'rate_limited' ||
          reason === 'unavailable' ||
          reason === 'timeout'
        ) {
          if (++failures >= 3 || reason === 'rate_limited' || probe) {
            retryAt = now() + cooldown
            generation++
            pump()
          }
        } else if (reason !== 'deadline' && reason !== 'cancelled') {
          failures = 0
          retryAt = 0
        }
      }
      item.finish(result)
    }
    const remaining = item.deadline - now()
    function abort(reason) {
      controller.abort()
      settle({ reason })
    }
    const timer = setTimeout(
      () => abort(remaining < item.timeout ? 'deadline' : 'timeout'),
      Math.min(item.timeout, remaining),
    )
    item.cancel = () => abort('cancelled')
    try {
      const url = await item.task(controller.signal)
      settle({ url, reason: url ? undefined : 'no_match' })
    } catch (error) {
      settle({ reason: classify(error) })
    } finally {
      // A library may not implement AbortSignal. Retain its slot until the
      // underlying operation actually settles, even after replying on timeout.
      active--
      pump()
    }
  }

  return (task, timeout, deadline, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve({ reason: 'cancelled' })
      if (queue.size >= maxQueue || now() >= deadline)
        return resolve({ reason: 'busy' })
      const item = { task, timeout, deadline, finish }
      const onAbort = () => item.cancel()
      function finish(result) {
        signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      item.cancel = () => {
        clearTimeout(item.timer)
        queue.delete(item)
        finish({ reason: 'cancelled' })
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      item.timer = setTimeout(
        () => {
          queue.delete(item)
          finish({ reason: 'busy' })
        },
        Math.min(waitMs, deadline - now()),
      )
      queue.add(item)
      pump()
    })
}

module.exports = { createGuard }
