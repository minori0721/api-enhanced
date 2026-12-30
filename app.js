#!/usr/bin/env node
async function start() {
  const generateConfig = require('./generateConfig')
  await generateConfig()
  require('./server').serveNcmApi()
}
start()
