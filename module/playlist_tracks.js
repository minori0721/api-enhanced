// 收藏单曲到歌单 从歌单删除歌曲

const createOption = require('../util/option.js')
module.exports = async (query, request) => {
  const tracks = query.tracks.split(',')
  const data = {
    op: query.op, // del,add
    pid: query.pid, // 歌单id
    trackIds: JSON.stringify(tracks), // 歌曲id
    imme: 'true',
  }

  try {
    const res = await request(
      `/api/playlist/manipulate/tracks`,
      data,
      createOption(query),
    )
    return {
      status: 200,
      body: {
        ...res,
      },
    }
  } catch (error) {
    // A 512 does not prove that the write failed. Let the caller check
    // membership instead of issuing another mutation with duplicated IDs.
    if (!error.body) throw error
    return { status: 200, body: error.body }
  }
}
