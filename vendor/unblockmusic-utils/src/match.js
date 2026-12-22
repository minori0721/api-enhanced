const providers = require('./providers')
const { createGuard } = require('./guard')
const policy = require('../../../util/runtime-policy').runtimePolicy()
const names = Object.keys(providers)
// unm runs its own multi-provider lookup and cannot cancel in-flight work.
const guards = new Map(
  names.map((name) => [
    name,
    createGuard({
      limit: name === 'unm' ? Math.min(16, policy.perSource) : policy.perSource,
      maxQueue: policy.matches,
    }),
  ]),
)

const messages = {
  no_match: 'No available source found',
  timeout: 'Source timed out',
  rate_limited: 'Source rate limited',
  source_error: 'Source request failed',
  unavailable: 'Source unavailable',
  source_unavailable: 'Source unavailable',
  circuit_open: 'Source cooling down',
  busy: 'Source busy',
  cancelled: 'Request cancelled',
}

function failure(code, reason, message) {
  return { code, reason, message, data: null }
}

function sourceList(value) {
  if (typeof value !== 'string' || value.length > 256) return []
  return value.split(',').filter((name) => guards.has(name))
}

// A legacy source still means exactly one provider. A cooperating player can
// supply the remaining order and let the server finish the same search once.
async function matchID(id, source = null, { cascade, skip, signal } = {}) {
  if (!id) return failure(400, 'invalid_request', 'Missing id parameter')
  if (source && !guards.has(source))
    return failure(404, 'unknown_source', 'Unknown source')

  const grouped = source && typeof cascade === 'string' && cascade.length <= 256
  const excluded = source ? [] : sourceList(skip)
  const order = grouped
    ? [...new Set([source, ...sourceList(cascade), ...names])]
    : source
      ? [source]
      : names.filter((name) => !excluded.includes(name))
  const deadline = Date.now() + 11500
  const attempted = []
  const wrap = (result, complete) =>
    grouped ? { ...result, attempted, complete } : result
  let reason = 'no_match'
  for (const name of order) {
    if (signal?.aborted)
      return wrap(failure(500, 'cancelled', messages.cancelled), true)
    if (Date.now() >= deadline)
      return wrap(failure(500, 'timeout', messages.timeout), false)
    attempted.push(name)
    let resolve
    try {
      resolve = providers[name]()
    } catch {
      reason = 'source_unavailable'
      continue
    }
    const timeout = name === 'unm' ? 8000 : 5000
    const result = await guards.get(name)(
      (abort) => resolve(id, abort),
      timeout,
      deadline,
      signal,
    )
    if (result.reason === 'cancelled')
      return wrap(failure(500, 'cancelled', messages.cancelled), true)
    if (result.reason === 'deadline')
      return wrap(failure(500, 'timeout', messages.timeout), false)
    if (typeof result.url === 'string' && result.url) {
      return wrap(
        {
          code: 200,
          message: 'success',
          data: { url: result.url, source: name },
        },
        attempted.length === order.length,
      )
    }
    if (result.reason === 'busy' && Date.now() >= deadline) {
      attempted.pop()
      return wrap(failure(500, 'timeout', messages.timeout), false)
    }
    if (result.reason && result.reason !== 'no_match') reason = result.reason
  }
  return wrap(failure(500, reason, messages[reason]), true)
}

module.exports = { matchID }
