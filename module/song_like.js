// 喜欢歌曲

const createOption = require('../util/option.js')
module.exports = (query, request) => {
  const like = ![false, 'false', 0, '0'].includes(query.like)
  const data = { trackId: query.id, like }
  if (query.uid != null) data.userid = query.uid
  if (query.userActionMap) data.userActionMap = query.userActionMap
  if (query.sceneParams) data.sceneParams = query.sceneParams
  return request(`/api/song/like`, data, createOption(query))
}
