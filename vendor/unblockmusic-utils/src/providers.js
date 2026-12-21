// Literal imports keep the dependency graph visible to bundlers. Load only on use.
module.exports = Object.freeze({
  byfuns: () => require('../modules/byfuns').byfuns,
  ddyr: () => require('../modules/ddyr').ddyr,
  gdmusic: () => require('../modules/gdmusic').gdmusic,
  msls: () => require('../modules/msls').msls,
  oi: () => require('../modules/oi').oi,
  qijieya: () => require('../modules/qijieya').qijieya,
  unm: () => require('../modules/unm').unm,
});
