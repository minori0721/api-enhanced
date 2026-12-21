const assert = require('assert')
const main = require('./main')
const zstd = require('./util/zstd')

describe('Aurora offline contracts', () => {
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
    for (const like of ['true', 'false']) {
      const data = require('./module/song_like')(
        { id: 7, uid: 3, like },
        request,
      )
      assert.deepStrictEqual(data, {
        trackId: 7,
        userid: 3,
        like: like === 'true',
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

  it('keeps normal playback on the original request path', async () => {
    const body = await require('./module/song_url_v1')(
      { id: 7, level: 'standard' },
      (path, data) => data,
    )
    assert.strictEqual(body.ids, '[7]')
    assert.strictEqual(body.level, 'standard')
  })
})

describe('methods in server.js', () => {
  it('shares Vercel initialization across requests and retries failed startup', async () => {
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
