// Vercel owns the listener. Concurrent cold-start requests share one Express app.
if (!process.env.API_PROFILE) process.env.API_PROFILE = 'vercel'
const generateConfig = require('../generateConfig')
const { constructServer } = require('../server')

let ready
module.exports = async (req, res) => {
  if (!ready) {
    ready = generateConfig()
      .then(() => constructServer())
      .catch((error) => {
        ready = undefined
        throw error
      })
  }
  const app = await ready
  return app(req, res)
}
