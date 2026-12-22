require('dotenv').config()
const fs = require('fs')
const path = require('path')
const express = require('express')
const request = require('./util/request')
const apiCache = require('./util/apicache')
const { runtimePolicy } = require('./util/runtime-policy')
const { cookieToJson, getCookieHeader, hasCookie } = require('./util/index')
const fileUpload = require('express-fileupload')
const decode = require('safe-decode-uri-component')
const logger = require('./util/logger.js')

// Only anonymous catalog reads may share a response. Some write routes also
// accept GET, and the cache key does not include the HTTP method or body.
const publicReads = new Set([
  '/search',
  '/cloudsearch',
  '/song/detail',
  '/lyric',
  '/lyric/new',
  '/album',
  '/artists',
])
const publicParams = new Set([
  'id',
  'ids',
  'keywords',
  'type',
  'limit',
  'offset',
  'randomCNIP',
  'timestamp',
])

function isPublicRead(req) {
  return (
    req.method === 'GET' &&
    publicReads.has(req.path) &&
    !process.env.NETEASE_COOKIE &&
    !req.headers.cookie &&
    !req.headers.authorization &&
    !req.headers['transfer-encoding'] &&
    !(Number(req.headers['content-length']) > 0) &&
    !req.files &&
    (!req.body || !Object.keys(req.body).length) &&
    Object.keys(req.query).every(
      (key) => publicParams.has(key) && typeof req.query[key] === 'string',
    )
  )
}

/**
 * @typedef {{
 *   identifier?: string,
 *   route: string,
 *   module: any
 * }} ModuleDefinition
 */

/**
 * @typedef {{
 *   port?: number,
 *   host?: string,
 *   moduleDefs?: ModuleDefinition[]
 * }} NcmApiOptions
 */

/**
 * @typedef {{
 *  server?: import('http').Server,
 * }} ExpressExtension
 */

/**
 * Get the module definitions dynamically.
 *
 * @param {string} modulesPath The path to modules (JS).
 * @param {Record<string, string>} [specificRoute] The specific route of specific modules.
 * @param {boolean} [doRequire] If true, require() the module directly.
 * Otherwise, print out the module path. Default to true.
 * @returns {Promise<ModuleDefinition[]>} The module definitions.
 *
 * @example getModuleDefinitions("./module", {"album_new.js": "/album/create"})
 */
async function getModulesDefinitions(
  modulesPath,
  specificRoute,
  doRequire = true,
) {
  const files = await fs.promises.readdir(modulesPath)
  const parseRoute = (/** @type {string} */ fileName) =>
    specificRoute && fileName in specificRoute
      ? specificRoute[fileName]
      : `/${fileName.replace(/\.js$/i, '').replace(/_/g, '/')}`

  const modules = files
    .reverse()
    .filter((file) => file.endsWith('.js'))
    .map((file) => {
      const identifier = file.split('.').shift()
      const route = parseRoute(file)
      const modulePath = path.join(modulesPath, file)
      const module = doRequire ? require(modulePath) : modulePath

      return { identifier, route, module }
    })

  return modules
}

function parseCorsAllowOrigins(corsAllowOrigin) {
  if (!corsAllowOrigin) {
    return null
  }

  const origins = corsAllowOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  return origins.length > 0 ? origins : null
}

function getCorsAllowOrigin(allowOrigins, requestOrigin) {
  if (!allowOrigins) {
    return requestOrigin || '*'
  }

  if (allowOrigins.includes('*')) {
    return '*'
  }

  if (requestOrigin && allowOrigins.includes(requestOrigin)) {
    return requestOrigin
  }

  return null
}

function createConsoleSpinner(message = '启动中') {
  if (!process.stdout.isTTY) {
    return {
      stop() {},
    }
  }

  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
  let index = 0
  process.stdout.write(`${frames[index]} ${message}...`)
  const timer = setInterval(() => {
    index = (index + 1) % frames.length
    process.stdout.write(`\r${frames[index]} ${message}...`)
  }, 80)

  return {
    stop() {
      clearInterval(timer)
      process.stdout.write(`\r✔ ${message} 完成。\n`)
    },
  }
}

/**
 * Construct the server of NCM API.
 *
 * @param {ModuleDefinition[]} [moduleDefs] Customized module definitions [advanced]
 * @returns {Promise<import("express").Express>} The server instance.
 */
async function constructServer(moduleDefs) {
  const policy = runtimePolicy()
  const app = express()
  const { CORS_ALLOW_ORIGIN } = process.env
  const allowOrigins = parseCorsAllowOrigins(CORS_ALLOW_ORIGIN)
  app.set('trust proxy', true)

  /**
   * Serving static files
   */
  app.use(express.static(path.join(__dirname, 'public')))
  /**
   * CORS & Preflight request
   */
  app.use((req, res, next) => {
    if (req.path !== '/' && !req.path.includes('.')) {
      const corsAllowOrigin = getCorsAllowOrigin(
        allowOrigins,
        req.headers.origin,
      )
      const shouldSetVaryHeader = corsAllowOrigin && corsAllowOrigin !== '*'
      res.set({
        'Access-Control-Allow-Credentials': true,
        ...(corsAllowOrigin
          ? { 'Access-Control-Allow-Origin': corsAllowOrigin }
          : {}),
        ...(shouldSetVaryHeader ? { Vary: 'Origin' } : {}),
        'Access-Control-Allow-Headers': 'X-Requested-With,Content-Type',
        'Access-Control-Allow-Methods': 'PUT,POST,GET,DELETE,OPTIONS',
        'Content-Type': 'application/json; charset=utf-8',
      })
    }
    req.method === 'OPTIONS' ? res.status(204).end() : next()
  })

  /**
   * Cookie Parser
   */
  app.use((req, _, next) => {
    req.cookies = {}
    getCookieHeader(req.headers)
      .split(';')
      .forEach((pair) => {
        let crack = pair.indexOf('=')
        if (crack < 1 || crack == pair.length - 1) return
        req.cookies[decode(pair.slice(0, crack)).trim()] = decode(
          pair.slice(crack + 1),
        ).trim()
      })
    next()
  })

  /**
   * Body Parser and File Upload
   */
  const MAX_UPLOAD_SIZE_MB = 500
  const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024

  app.use(express.json({ limit: `${MAX_UPLOAD_SIZE_MB}mb` }))
  app.use(
    express.urlencoded({ extended: false, limit: `${MAX_UPLOAD_SIZE_MB}mb` }),
  )

  app.use(
    fileUpload({
      limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
      },
      useTempFiles: true,
      tempFileDir: require('os').tmpdir(),
      abortOnLimit: true,
      parseNested: true,
    }),
  )

  /**
   * Cache
   */
  const catalogCache = apiCache
    .newInstance({
      memory: {
        maxBytes: policy.cacheBytes,
        maxEntries: 2000,
        maxEntryBytes: 512 * 1024,
      },
      // CORS is negotiated for each request, including cache hits.
      headerBlacklist: ['access-control-allow-origin', 'vary', 'set-cookie'],
    })
    .middleware(
      '2 minutes',
      (_, res) =>
        res.statusCode === 200 &&
        !res.hasHeader('set-cookie') &&
        !res.locals.skipCache,
    )
  // Share only a transient HTTP status, never an error body or session headers.
  const pendingReads = new Map()
  const failedReads = new Map()
  let activeMatches = 0
  app.use((req, res, next) => {
    if (isPublicRead(req)) {
      if (
        req.headers['x-apicache-bypass'] ||
        req.headers['x-apicache-force-fetch']
      )
        return catalogCache(req, res, next)
      const key = req.hostname + req.originalUrl
      const unavailable = (status) => {
        res.set('Cache-Control', 'private, no-store')
        return res
          .status(status)
          .json({ code: status, msg: 'Service unavailable', data: null })
      }
      const recent = failedReads.get(key)
      if (recent && recent.until > Date.now()) return unavailable(recent.status)
      failedReads.delete(key)
      const pending = pendingReads.get(key)
      if (pending) {
        return pending.then((result) => {
          if (res.destroyed) return
          if (result?.status) return unavailable(result.status)
          if (result?.body) {
            res.set('Cache-Control', 'private, no-store')
            return res.type('json').send(result.body)
          }
          catalogCache(req, res, next)
        })
      }
      if (pendingReads.size < 256) {
        pendingReads.set(
          key,
          new Promise((resolve) => {
            const done = () => {
              res.off('finish', done)
              res.off('close', done)
              pendingReads.delete(key)
              if (
                res.writableFinished &&
                [502, 503, 504].includes(res.statusCode) &&
                !res.hasHeader('set-cookie')
              ) {
                if (failedReads.size >= 256)
                  failedReads.delete(failedReads.keys().next().value)
                failedReads.set(key, {
                  status: res.statusCode,
                  until: Date.now() + 1000,
                })
                return resolve({ status: res.statusCode })
              }
              if (res.writableFinished && res.locals.oversizedBody) {
                return resolve({ body: res.locals.oversizedBody })
              }
              resolve()
            }
            res.once('finish', done)
            res.once('close', done)
          }),
        )
      }
      return catalogCache(req, res, next)
    }
    res.set('Cache-Control', 'private, no-store')
    // Reserve capacity for direct playback and account actions under match load.
    if (/^\/song\/url\/match\/?$/i.test(req.path)) {
      if (activeMatches >= policy.matches) {
        res.set('Retry-After', '3')
        res.set('Access-Control-Expose-Headers', 'Retry-After')
        return res.status(429).json({
          code: 429,
          reason: 'busy',
          data: [],
          msg: 'Too many requests',
        })
      }
      activeMatches++
      const controller = new AbortController()
      res.locals.matchSignal = controller.signal
      res.once('close', () => {
        activeMatches--
        if (!res.writableFinished) controller.abort()
      })
    }
    next()
  })

  /**
   * Special Routers
   */
  const special = {
    'daily_signin.js': '/daily_signin',
    'fm_trash.js': '/fm_trash',
    'personal_fm.js': '/personal_fm',
  }

  /**
   * Load every modules in this directory
   */
  const moduleDefinitions =
    moduleDefs ||
    (await getModulesDefinitions(path.join(__dirname, 'module'), special))

  for (const moduleDef of moduleDefinitions) {
    // Register the route.
    app.all(moduleDef.route, async (req, res) => {
      ;[req.query, req.body].forEach((item) => {
        // item may be undefined (some environments / middlewares).
        // Guard access to avoid "Cannot read properties of undefined (reading 'cookie')".
        if (item && typeof item.cookie === 'string') {
          item.cookie = cookieToJson(decode(item.cookie))
        }
      })

      const queryCookie = req.query && req.query.cookie
      const bodyCookie = req.body && req.body.cookie
      const fileCookie = req.files && req.files.cookie
      const cookie = hasCookie(fileCookie)
        ? fileCookie
        : hasCookie(bodyCookie)
          ? bodyCookie
          : hasCookie(queryCookie)
            ? queryCookie
            : req.cookies
      const query = Object.assign({}, req.query, req.body, req.files, {
        cookie,
      })
      if (res.locals.matchSignal) query.matchSignal = res.locals.matchSignal

      try {
        const moduleResponse = await moduleDef.module(query, (...params) => {
          const obj = [...params]
          const options = obj[2] || {}
          let ip = ''

          if (options.randomCNIP) {
            ip = global.cnIp
          } else {
            ip = req.ip

            if (ip.substring(0, 7) == '::ffff:') {
              ip = ip.substring(7)
            }
            if (ip == '::1') {
              ip = global.cnIp
            }
          }

          obj[2] = {
            ...options,
            ip,
          }
          // Leave writes, uploads and user-specified shorter deadlines alone.
          if (
            publicReads.has(moduleDef.route) ||
            moduleDef.route === '/song/url/v1' ||
            moduleDef.route === '/playlist/detail'
          ) {
            const limit = moduleDef.route === '/playlist/detail' ? 14000 : 11000
            const requested = Number(options.timeout)
            obj[2].timeout = requested > 0 ? Math.min(requested, limit) : limit
          }

          return request(...obj)
        })
        logger.info(
          `Request: ${moduleDef.route}`,
          Number(moduleResponse.status),
        )

        // 夹带私货部分：如果开启了通用解锁，并且是获取歌曲URL的接口，则尝试解锁（如果需要的话）ヾ(≧▽≦*)o
        if (
          req.baseUrl === '/song/url/v1' &&
          process.env.ENABLE_GENERAL_UNBLOCK === 'true'
        ) {
          const song = moduleResponse.body.data[0]
          if (
            song.freeTrialInfo !== null ||
            !song.url ||
            [1, 4].includes(song.fee)
          ) {
            const { matchID } = require('./vendor/unblockmusic-utils/src/match')
            const result = await matchID(req.query.id)
            if (result.data?.url) {
              song.url = result.data.url
              song.freeTrialInfo = null
            }
          }
          if (song.url && song.url.includes('kuwo')) {
            const proxy = process.env.PROXY_URL
            const useProxy = process.env.ENABLE_PROXY || 'false'
            if (useProxy === 'true' && proxy) {
              song.proxyUrl = proxy + song.url
            }
          }
        }

        const cookies = moduleResponse.cookie
        res.locals.skipCache = Boolean(
          cookies?.length || moduleResponse.body?.code !== 200,
        )
        if (!query.noCookie) {
          if (Array.isArray(cookies) && cookies.length > 0) {
            if (req.protocol === 'https') {
              // Try to fix CORS SameSite Problem
              res.append(
                'Set-Cookie',
                cookies.map((cookie) => {
                  return cookie + '; SameSite=None; Secure'
                }),
              )
            } else {
              res.append('Set-Cookie', cookies)
            }
          }
        }
        if (moduleResponse.redirectUrl) {
          res.redirect(moduleResponse.status || 302, moduleResponse.redirectUrl)
          return
        }

        res.status(moduleResponse.status).send(moduleResponse.body)
      } catch (/** @type {*} */ moduleResponse) {
        logger.error(
          `Request failed: ${moduleDef.route}`,
          Number(moduleResponse.status) || 500,
        )
        if (!moduleResponse.body) {
          res.status(404).send({
            code: 404,
            data: null,
            msg: 'Not Found',
          })
          return
        }
        if (moduleResponse.body.code == '301')
          moduleResponse.body.msg = '需要登录'
        if (!query.noCookie && moduleResponse.cookie?.length) {
          res.append('Set-Cookie', moduleResponse.cookie)
        }

        res.status(moduleResponse.status).send(moduleResponse.body)
      }
    })
  }

  return app
}

/**
 * Serve the NCM API.
 * @param {NcmApiOptions} options
 * @returns {Promise<import('express').Express & ExpressExtension>}
 */
async function serveNcmApi(options = {}) {
  const port = Number(options.port || process.env.PORT || '3000')
  const host = options.host || process.env.HOST || ''

  const spinner = createConsoleSpinner('服务启动中')

  const app = await constructServer(options.moduleDefs)

  spinner.stop()

  /** @type {import('express').Express & ExpressExtension} */
  const appExt = app
  appExt.server = app.listen(port, host, () => {
    console.log(`
 █████╗ ██████╗ ██╗      ███████╗███╗   ██╗██╗  ██╗ █████╗ ███╗   ██╗ ██████╗███████╗██████╗ 
██╔══██╗██╔══██╗██║      ██╔════╝████╗  ██║██║  ██║██╔══██╗████╗  ██║██╔════╝██╔════╝██╔══██╗
███████║██████╔╝██║█████╗█████╗  ██╔██╗ ██║███████║███████║██╔██╗ ██║██║     █████╗  ██║  ██║
██╔══██║██╔═══╝ ██║╚════╝██╔══╝  ██║╚██╗██║██╔══██║██╔══██║██║╚██╗██║██║     ██╔══╝  ██║  ██║
██║  ██║██║     ██║      ███████╗██║ ╚████║██║  ██║██║  ██║██║ ╚████║╚██████╗███████╗██████╔╝
╚═╝  ╚═╝╚═╝     ╚═╝      ╚══════╝╚═╝  ╚═══╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝ ╚═════╝╚══════╝╚═════╝ 
    `)
    logger.info(
      `Server started successfully @ http://${host ? host : 'localhost'}:${port}`,
    )
  })

  return appExt
}

module.exports = {
  constructServer,
  serveNcmApi,
  getModulesDefinitions,
}
