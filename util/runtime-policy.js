// Never accept limits from request parameters.
function runtimePolicy(env = process.env) {
  const profile =
    env.API_PROFILE || (env.VERCEL === '1' ? 'vercel' : 'standard')
  if (!['standard', 'vercel'].includes(profile)) {
    throw new Error('API_PROFILE must be standard or vercel')
  }
  const vercel = profile === 'vercel'
  function limit(name, fallback, max) {
    if (!env[name]) return fallback
    const value = Number(env[name])
    if (!Number.isInteger(value) || value < 1 || value > max) {
      throw new Error(`${name} must be an integer between 1 and ${max}`)
    }
    return value
  }
  return Object.freeze({
    profile,
    matches: limit('API_MATCH_LIMIT', vercel ? 512 : 1024, 4096),
    perSource: limit('API_SOURCE_LIMIT', vercel ? 64 : 96, 256),
    cacheBytes: limit('API_CACHE_MIB', vercel ? 32 : 64, 512) * 1024 * 1024,
  })
}

module.exports = { runtimePolicy }
