// 网易云歌曲解灰(适配SPlayer的UNM-Server)
// 支持qq音乐、酷狗音乐、酷我音乐、咪咕音乐、第三方网易云API等等(来自GD音乐台)

const logger = require('../util/logger.js')

module.exports = async (query, request) => {
  try {
    const { matchID } = require('../vendor/unblockmusic-utils/src/match')
    const result = await matchID(query.id, query.source, {
      cascade: query.cascade,
      skip: query.skip,
      signal: query.matchSignal,
    })
    const batch = result.attempted
      ? { attempted: result.attempted, complete: result.complete }
      : null
    if (!result.data) {
      // Keep the legacy HTTP status and data shape; reason is additive.
      return {
        // Opt-in batches return their progress even when nothing matched.
        status: batch ? 200 : 500,
        body: {
          ...batch,
          code: 500,
          msg: result.message,
          data: [],
          reason: result.reason,
        },
      }
    }
    const proxy = process.env.PROXY_URL
    const useProxy = process.env.ENABLE_PROXY || 'false'
    if (result.data.url && result.data.url.includes('kuwo')) {
      result.proxyUrl =
        useProxy === 'true' ? proxy + result.data.url : result.data.url
    }
    return {
      status: 200,
      body: {
        code: 200,
        data: result.data.url,
        ...(batch && { ...batch, source: result.data.source }),
        proxyUrl: result.proxyUrl || '',
      },
    }
  } catch {
    logger.error('Audio match failed internally')
    return {
      status: 500,
      body: {
        code: 500,
        msg: 'unblock error',
        reason: 'internal_error',
        data: [],
      },
    }
  }
}
