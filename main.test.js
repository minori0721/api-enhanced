const assert = require('assert')
const main = require('./main')
const zstd = require('./util/zstd')

describe('Aurora offline contracts', () => {
  it('loads PAC only on demand and isolates proxy agents per request', async () => {
    const request = require('./util/request')
    const pac = require.resolve('pac-proxy-agent')
    const axios = require('axios').default
    const original = axios.defaults.adapter
    const agents = []
    const send = (proxy) =>
      request('/api/example', {}, { crypto: 'api', cookie: {}, proxy })
    try {
      axios.defaults.adapter = async ({ httpsAgent }) => {
        agents.push(httpsAgent)
        return { status: 200, data: { code: 200 }, headers: {} }
      }
      await send()
      await send('http://proxy.invalid:3128')
      await send('https://proxy.invalid:443')
      assert.strictEqual(require.cache[pac], undefined)
      await send('pac+https://proxy.invalid/one.pac')
      await send('pac+https://proxy.invalid/two.pac')
      await send()
      assert.strictEqual(agents.length, 6)
      const { PacProxyAgent } = require.cache[pac].exports
      assert.ok(agents[3] instanceof PacProxyAgent)
      assert.ok(agents[4] instanceof PacProxyAgent)
      assert.notStrictEqual(agents[3], agents[4])
      assert.ok(agents[5] instanceof require('https').Agent)
    } finally {
      axios.defaults.adapter = original
    }
  })

  it('reads live playback settings without reloading dotenv per request', async () => {
    const playback = require('./module/song_url_v1')
    const dotenv = require('dotenv')
    const original = dotenv.config
    const saved = process.env.ENABLE_RANDOM_CN_IP
    try {
      dotenv.config = () => assert.fail('unexpected dotenv reload')
      for (const enabled of [true, false]) {
        process.env.ENABLE_RANDOM_CN_IP = String(enabled)
        const result = await playback(
          { id: 7, level: 'standard' },
          (_, data, options) => options.randomCNIP,
        )
        assert.strictEqual(result, enabled)
      }
    } finally {
      dotenv.config = original
      if (saved === undefined) delete process.env.ENABLE_RANDOM_CN_IP
      else process.env.ENABLE_RANDOM_CN_IP = saved
    }
  })

  it('omits only nullish cookie fields and preserves escaping', () => {
    const { cookieObjToString } = require('./util')
    assert.strictEqual(
      cookieObjToString({
        deviceId: undefined,
        absent: null,
        zero: 0,
        flag: false,
        empty: '',
        'a b': 'a=b;c',
      }),
      'zero=0; flag=false; empty=; a%20b=a%3Db%3Bc',
    )
  })

  it('forwards optional like context only when provided', () => {
    const like = require('./module/song_like')
    const payload = (_, data) => data
    assert.deepStrictEqual(like({ id: 7 }, payload), {
      trackId: 7,
      like: true,
    })
    const context = { userActionMap: { action: 1 }, sceneParams: 'test' }
    const query = { id: 7, uid: 0, like: '0', ...context }
    assert.deepStrictEqual(like(query, payload), {
      trackId: 7,
      userid: 0,
      like: false,
      ...context,
    })
  })

  it('returns no malformed proxy URL when the prefix is missing', async () => {
    const match = require('./module/song_url_match')
    const backend = require('./vendor/unblockmusic-utils/src/match')
    const original = backend.matchID
    const url = 'https://kuwo.invalid/fixture'
    const saved = {
      ENABLE_PROXY: process.env.ENABLE_PROXY,
      PROXY_URL: process.env.PROXY_URL,
    }
    try {
      backend.matchID = async () => ({ data: { url } })
      for (const [enabled, prefix, expected] of [
        ['true', undefined, url],
        ['true', '   ', url],
        ['false', 'https://example.invalid/', url],
        ['true', 'https://example.invalid/', 'https://example.invalid/' + url],
      ]) {
        process.env.ENABLE_PROXY = enabled
        if (prefix === undefined) delete process.env.PROXY_URL
        else process.env.PROXY_URL = prefix
        const { body } = await match({ id: 7 })
        assert.strictEqual(body.data, url)
        assert.strictEqual(body.proxyUrl, expected)
        const playback = await require('./module/song_url_v1')({
          id: 7,
          unblock: 'true',
        })
        assert.strictEqual(playback.body.data[0].proxyUrl, expected)
      }
    } finally {
      backend.matchID = original
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('chooses deployment budgets with explicit overrides and bounded inputs', () => {
    const { runtimePolicy } = require('./util/runtime-policy')
    const defaults = runtimePolicy({})
    const cloud = runtimePolicy({ VERCEL: '1' })
    assert.strictEqual(defaults.matches, 1024)
    assert.strictEqual(defaults.perSource, 96)
    assert.strictEqual(cloud.matches, 512)
    assert.strictEqual(cloud.perSource, 64)
    assert.strictEqual(cloud.cacheBytes, 32 * 1024 * 1024)
    const custom = runtimePolicy({
      VERCEL: '1',
      API_PROFILE: 'standard',
      API_CACHE_MIB: '8',
      API_SOURCE_LIMIT: '12',
    })
    assert.strictEqual(custom.matches, defaults.matches)
    assert.strictEqual(custom.cacheBytes, 8 * 1024 * 1024)
    assert.strictEqual(custom.perSource, 12)
    assert.throws(() => runtimePolicy({ API_PROFILE: 'bad' }))
    assert.throws(() => runtimePolicy({ API_MATCH_LIMIT: '-1' }))
  })

  it('bounds the LRU by bytes and entries and expires even before timers run', () => {
    const MemoryCache = require('./util/memory-cache')
    const cache = new MemoryCache({ maxBytes: 10, maxEntries: 2 })
    cache.add('a', 1, 60000, null, 4)
    cache.add('b', 2, 60000, null, 3)
    assert.strictEqual(cache.getValue('a'), 1)
    cache.add('c', 3, 60000, null, 2)
    assert.strictEqual(cache.has('b'), false)
    cache.add('c', 4, 60000, null, 9)
    assert.strictEqual(cache.has('a'), false)
    assert.strictEqual(cache.bytes, 9)
    let expired = 0
    cache.add('c', 5, 0, () => expired++, 2)
    assert.strictEqual(cache.getValue('c'), undefined)
    assert.strictEqual(expired, 1)
    assert.strictEqual(cache.size, 0)
    assert.strictEqual(cache.bytes, 0)
  })

  it('reads complete and flushed zstd frames, rejects incomplete blocks', () => {
    const frame = Buffer.from('28b52ffd005028000068656c6c6f010000', 'hex')
    assert.strictEqual(zstd.decompress(frame).toString(), 'hello')
    assert.strictEqual(
      zstd.decompress(frame.subarray(0, -3)).toString(),
      'hello',
    )
    for (let n = 6; n < 14; n++) {
      assert.throws(() => zstd.decompress(frame.subarray(0, n)))
    }
    const complete = zstd.compress(frame)
    assert.deepStrictEqual(zstd.decompress(complete), frame)
    for (const trim of [1, 2, 3]) {
      assert.throws(() => zstd.decompress(complete.subarray(0, -trim)))
    }
  })

  it('validates multi-block zstd frames', () => {
    const payload = Buffer.from('abcd'.repeat(50000))
    const frame = zstd.compress(payload)
    assert.deepStrictEqual(zstd.decompress(frame), payload)
    assert.throws(() => zstd.decompress(frame.subarray(0, -1)))
  })

  it('keeps providers lazy and rejects unknown names offline', async () => {
    const { matchID } = require('./vendor/unblockmusic-utils/src/match')
    const unm = require.resolve('./vendor/unblockmusic-utils/modules/unm')
    assert.strictEqual((await matchID(1, 'unlisted')).code, 404)
    assert.strictEqual((await matchID(1, 'constructor')).code, 404)
    assert.strictEqual((await matchID()).code, 400)
    assert.strictEqual(require.cache[unm], undefined)
  })

  it('registers every bundled provider in fallback order', () => {
    const providers = require('./vendor/unblockmusic-utils/src/providers')
    const modules = require('fs').readdirSync(
      './vendor/unblockmusic-utils/modules',
    )
    const names = Object.keys(providers)
    assert.deepStrictEqual(
      names.map((name) => name + '.js'),
      modules.filter((file) => file.endsWith('.js')).sort(),
    )
    for (const name of names) {
      const handler = providers[name]()
      assert.strictEqual(typeof handler, 'function')
      assert.strictEqual(
        handler,
        require('./vendor/unblockmusic-utils/modules/' + name)[name],
      )
    }
    assert.strictEqual(
      typeof require('@unblockneteasemusic/server'),
      'function',
    )
  })

  it('encodes one WEAPI form per Aurora endpoint without network access', async () => {
    const axios = require('axios').default
    const request = require('./util/request')
    const original = axios.defaults.adapter
    const endpoints = [
      'album',
      'album_detail_dynamic',
      'album_sub',
      'artist_album',
      'artist_mv',
      'artist_sub',
      'artist_top_song',
      'artists',
      'cloud_match',
      'cloud_upload_token',
      'login_cellphone',
      'login_status',
      'song_detail',
      'user_cloud',
      'user_cloud_detail',
      'user_detail',
      'user_playlist',
      'vip_info',
    ]
    const query = {
      id: '7',
      ids: '7,8',
      uid: 1,
      sid: 7,
      asid: 8,
      t: 1,
      filename: 'test.mp3',
      fileSize: 123,
      md5: '0'.repeat(32),
      phone: '00000000000',
      captcha: '000000',
      cookie: { os: 'pc' },
    }
    const forms = []
    try {
      axios.defaults.adapter = async ({ url, data }) => {
        const { pathname } = new URL(url)
        if (pathname.startsWith('/weapi/'))
          forms.push(new URLSearchParams(data))
        // The cloud upload module also checks the file and discovers the upload host.
        const body = { code: 200 }
        if (pathname.endsWith('/token/alloc'))
          body.result = { objectKey: 'test' }
        if (pathname === '/lbs') body.upload = ['https://test.invalid']
        return { status: 200, headers: {}, data: body }
      }
      for (const name of endpoints) {
        forms.length = 0
        const handler = require('./module/' + name)
        const result = await handler({ ...query }, request)
        assert.strictEqual(result.status, 200, name)
        assert.strictEqual(forms.length, 1, name)
        assert.match(forms[0].get('encSecKey'), /^[0-9a-f]{256}$/, name)
        assert.match(forms[0].get('params'), /^[A-Za-z0-9+/]+=*$/, name)
      }
    } finally {
      axios.defaults.adapter = original
    }
  })

  it('keeps login and VIP response contracts', async () => {
    const body = { code: 200, profile: { userId: 42 } }
    const result = await require('./module/login_status')({}, async () => ({
      body,
    }))
    assert.deepStrictEqual(result.body.data, body)
    const request = (path, data) => data
    assert.deepStrictEqual(require('./module/vip_info')({ uid: 42 }, request), {
      userId: 42,
    })
  })

  it('preserves like, playlist and cloud parameters without writes', async () => {
    const request = (path, data) => data
    for (const like of ['true', 'false', true, false, 1, 0, '0']) {
      const data = require('./module/song_like')(
        { id: 7, uid: 3, like },
        request,
      )
      assert.deepStrictEqual(data, {
        trackId: 7,
        userid: 3,
        like: ['true', true, 1].includes(like),
      })
    }
    const playlist = await require('./module/playlist_tracks')(
      { op: 'add', pid: 3, tracks: '7,8' },
      request,
    )
    assert.deepStrictEqual(JSON.parse(playlist.body.trackIds), ['7', '8'])
    const cloud = require('./module/cloud_match')(
      { uid: 1, sid: 2, asid: 3 },
      request,
    )
    assert.deepStrictEqual(cloud, { userId: 1, songId: 2, adjustSongId: 3 })
    await assert.rejects(require('./module/cloud_upload_token')({}, request), {
      status: 400,
    })
  })

  it('never replays an uncertain playlist edit', async () => {
    const calls = []
    const result = await require('./module/playlist_tracks')(
      { op: 'add', pid: 3, tracks: '7,8' },
      async (_, data) => {
        calls.push(JSON.parse(data.trackIds))
        throw { status: 512, body: { code: 512 } }
      },
    )
    assert.deepStrictEqual(calls, [['7', '8']])
    assert.strictEqual(result.body.code, 512)
  })

  it('keeps normal playback on the original request path', async () => {
    const body = await require('./module/song_url_v1')(
      { id: 7, level: 'standard' },
      (path, data) => data,
    )
    assert.strictEqual(body.ids, '[7]')
    assert.strictEqual(body.level, 'standard')
  })

  it('cools transient failures, not misses, and admits one recovery probe', async () => {
    const { createGuard } = require('./vendor/unblockmusic-utils/src/guard')
    let now = 0
    const guard = createGuard({ limit: 2, now: () => now, cooldown: 100 })
    const run = (fn) => guard(fn, 1000, now + 2000)
    const down = async () => {
      throw { response: { status: 503 } }
    }
    for (let i = 0; i < 5; i++) {
      assert.strictEqual((await run(async () => null)).reason, 'no_match')
    }
    for (let i = 0; i < 3; i++) await run(down)
    assert.strictEqual((await run(down)).reason, 'circuit_open')
    now += 101
    let finish
    const probe = run(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    assert.strictEqual((await run(down)).reason, 'circuit_open')
    finish('ok')
    assert.strictEqual((await probe).url, 'ok')
    assert.strictEqual((await run(async () => 'next')).url, 'next')
  })

  it('aborts slow requests without recycling a still occupied slot', async () => {
    const { createGuard } = require('./vendor/unblockmusic-utils/src/guard')
    const guard = createGuard({ limit: 1, maxQueue: 1 })
    const deadline = Date.now() + 3000
    let signal, finish
    const slow = guard(
      (s) =>
        new Promise((resolve) => {
          signal = s
          finish = resolve
        }),
      15,
      deadline,
    )
    const next = guard(async () => 'next', 1000, deadline)
    assert.strictEqual((await slow).reason, 'timeout')
    assert.strictEqual(signal.aborted, true)
    assert.strictEqual(
      (await guard(async () => 'overflow', 100, deadline)).reason,
      'busy',
    )
    finish('late')
    assert.strictEqual((await next).url, 'next')
  })

  it('cancels pending work and does not count a batch deadline as a source outage', async () => {
    const { createGuard } = require('./vendor/unblockmusic-utils/src/guard')
    const guard = createGuard({ limit: 1 })
    const untilAbort = (signal) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve(null), { once: true })
      })
    const controller = new AbortController()
    const pending = guard(
      untilAbort,
      2000,
      Date.now() + 5000,
      controller.signal,
    )
    let started = false
    const queued = guard(
      () => {
        started = true
      },
      2000,
      Date.now() + 5000,
      controller.signal,
    )
    controller.abort()
    assert.strictEqual((await pending).reason, 'cancelled')
    assert.strictEqual((await queued).reason, 'cancelled')
    assert.strictEqual(started, false)
    for (let i = 0; i < 3; i++) {
      const result = await guard(untilAbort, 5000, Date.now() + 25)
      assert.strictEqual(result.reason, 'deadline')
    }
    assert.strictEqual(
      (await guard(async () => 'ok', 500, Date.now() + 2000)).url,
      'ok',
    )
  })

  it('keeps legacy responses and tries each batched source at most once', async () => {
    const match = require('./module/song_url_match')
    const providers = require('./vendor/unblockmusic-utils/src/providers')
    const calls = [],
      saved = new Map()
    try {
      for (const name of Object.keys(providers)) {
        const mod = require('./vendor/unblockmusic-utils/modules/' + name)
        saved.set(mod, [name, mod[name]])
        mod[name] = async () => {
          calls.push(name)
          return null
        }
      }
      const query = { id: 7, source: 'msls' }
      const legacy = await match(query)
      assert.strictEqual(legacy.status, 500)
      assert.deepStrictEqual(calls.splice(0), ['msls'])
      const batch = await match({ ...query, cascade: 'oi,msls,constructor,oi' })
      assert.strictEqual(batch.body.complete, true)
      assert.deepStrictEqual(calls.slice(0, 2), ['msls', 'oi'])
      assert.deepStrictEqual(
        calls.slice().sort(),
        Object.keys(providers).sort(),
      )
      calls.length = 0
      await match({ id: 7, skip: 'msls,oi' })
      assert.ok(!calls.includes('oi') && !calls.includes('msls'))
      require('./vendor/unblockmusic-utils/modules/msls').msls = async () => {
        throw Object.assign(new Error('synthetic'), {
          response: { status: 503 },
        })
      }
      const failure = await match(query)
      assert.strictEqual(failure.status, 500)
      assert.strictEqual(failure.body.reason, 'unavailable')
      assert.strictEqual(failure.body.msg, 'Source unavailable')
    } finally {
      for (const [mod, [name, original]] of saved) mod[name] = original
    }
  })
})

describe('methods in server.js', () => {
  it('coalesces public reads without reusing CORS or Set-Cookie across callers', async () => {
    let calls = 0
    const app = await main.constructServer([
      {
        route: '/song/detail',
        module: async ({ ids }) => {
          const id = ++calls
          await new Promise((resolve) => setTimeout(resolve, 20))
          return {
            status: 200,
            body: { code: 200, id },
            cookie: ids === '2' ? ['demo=' + id] : [],
          }
        },
      },
    ])
    const server = app.listen(0, '127.0.0.1')
    await require('events').once(server, 'listening')
    try {
      const url =
        'http://127.0.0.1:' + server.address().port + '/song/detail?ids='
      const pair = (ids) =>
        Promise.all(
          ['https://a.invalid', 'https://b.invalid'].map(async (origin) => {
            const res = await fetch(url + ids, { headers: { origin } })
            assert.strictEqual(
              res.headers.get('access-control-allow-origin'),
              origin,
            )
            return (await res.json()).id
          }),
        )
      assert.deepStrictEqual(await pair('1'), [1, 1])
      const [a, b] = await pair('2')
      assert.notStrictEqual(a, b)
    } finally {
      server.close()
    }
  })

  it('isolates account POSTs even when the URL is identical', async () => {
    const app = await main.constructServer([
      {
        route: '/user/playlist',
        module: async ({ uid }) => ({ status: 200, body: { code: 200, uid } }),
      },
    ])
    const server = app.listen(0, '127.0.0.1')
    await require('events').once(server, 'listening')
    try {
      for (const uid of [1, 2]) {
        const res = await fetch(
          'http://127.0.0.1:' + server.address().port + '/user/playlist',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid }),
          },
        )
        assert.strictEqual((await res.json()).uid, uid)
        assert.match(res.headers.get('cache-control'), /no-store/)
      }
    } finally {
      server.close()
    }
  })

  it('shares Vercel initialization across requests and retries failed startup', async () => {
    const previousProfile = process.env.API_PROFILE
    const init = require('./generateConfig')
    const config = require.cache[require.resolve('./generateConfig')]
    const entry = require.resolve('./api/handler')
    let starts = 0
    const server = require('http').createServer()
    try {
      config.exports = async () => {
        if (++starts === 1) throw new Error('offline startup failure')
      }
      const handler = require(entry)
      await assert.rejects(handler(), /offline startup failure/)
      server.on('request', handler)
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const url = 'http://127.0.0.1:' + server.address().port + '/inner/version'
      const [get, post, options] = await Promise.all([
        fetch(url + '?test=1'),
        fetch(url, { method: 'POST' }),
        fetch(url, { method: 'OPTIONS' }),
      ])
      assert.strictEqual(starts, 2)
      for (const res of [get, post]) {
        assert.strictEqual(res.status, 200)
        assert.strictEqual(
          (await res.json()).data.version,
          require('./package.json').version,
        )
      }
      assert.strictEqual(options.status, 204)
    } finally {
      config.exports = init
      if (previousProfile === undefined) delete process.env.API_PROFILE
      else process.env.API_PROFILE = previousProfile
      delete require.cache[entry]
      server.close()
    }
  })

  it('has serveNcmApi', () => {
    assert.strictEqual(typeof main.serveNcmApi, 'function')
  })

  it('has getModulesDefinitions', () => {
    assert.strictEqual(typeof main.getModulesDefinitions, 'function')
  })
})

describe('methods in module', () => {
  it('has activate_init_profile', () => {
    assert.strictEqual(typeof main.activate_init_profile, 'function')
  })
})
