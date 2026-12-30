require('./util/env')
const fs = require('fs')
const path = require('path')
const registerAnonymous = require('./module/register_anonimous')
const {
  cookieToJson,
  generateRandomChineseIP,
  generateDeviceId,
} = require('./util/index')
const request = require('./util/request')
const { getXeapiPublicKey } = require('./util/xeapiKey')
const { loadNeapiKey } = require('./util/neapiKey')
const registerNeapikey = require('./module/register_neapikey')
const tmpPath = require('os').tmpdir()

async function refreshGuest(deviceId) {
  try {
    const res = await registerAnonymous({ timeout: 5000 }, request, deviceId)
    const cookie = res.body.cookie
    if (cookie) {
      const cookieObj = cookieToJson(cookie)
      if (!cookieObj.MUSIC_A) throw new Error('Missing anonymous session')
      request.setAnonymousToken(cookieObj.MUSIC_A)
      fs.writeFileSync(
        path.resolve(tmpPath, 'anonymous_token'),
        cookieObj.MUSIC_A,
        'utf-8',
      )
    }
  } catch (error) {
    console.warn('Anonymous registration failed')
  }
}

async function refreshPublicKey(deviceId) {
  try {
    let currentPublicKey = {}
    try {
      currentPublicKey = JSON.parse(
        fs.readFileSync(path.resolve(tmpPath, 'xeapi_public_key'), 'utf-8'),
      )
    } catch (_) {}
    const publicKey = await getXeapiPublicKey(currentPublicKey, deviceId)
    request.setPublicKey(publicKey)
    fs.writeFileSync(
      path.resolve(tmpPath, 'xeapi_public_key'),
      JSON.stringify(publicKey),
      'utf-8',
    )
  } catch (error) {
    console.warn('Public key refresh failed')
  }
}

async function refreshApiConfig() {
  try {
    const current = loadNeapiKey()
    await registerNeapikey(
      {
        version: current ? current.version : 0,
        behavior: current ? 'update' : 'open',
      },
      null,
    )
  } catch (error) {
    console.warn('API configuration refresh failed')
  }
}

async function generateConfig() {
  global.cnIp = generateRandomChineseIP()
  const deviceId = global.deviceId || generateDeviceId()
  global.deviceId = deviceId
  // The guest request depends on the public key, not the other API config.
  await Promise.all([
    refreshPublicKey(deviceId).then(() => refreshGuest(deviceId)),
    refreshApiConfig(),
  ])
}
module.exports = generateConfig
