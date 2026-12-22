// 喜欢歌曲

const createOption = require('../util/option.js')
module.exports = (query, request) => {
  const like = ![false, 'false', 0, '0'].includes(query.like)
  const data = {
    trackId: query.id,
    userid: query.uid,
    like: like,
  }
  return request(`/api/song/like`, data, createOption(query))
}
