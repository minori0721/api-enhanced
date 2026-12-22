const axios = require('axios');
const br = process.env.DISABLE_FLAC === 'true' ? 'standard' : 'hires';

/** * 通过ddyr音源获取音乐URL
 * @param {string} id - 网易云音乐歌曲ID
 * @returns {string|null} 音乐URL或null
 */

module.exports = {
    async ddyr(id, signal) {
        const response = await axios.get(`https://yy.zddyr.top/lx/api/?source=netease&songmid=${id}&quality=${br}`, { signal });
        if (response.data) {
            return response.data.url;
        }
        return null;
    }
}
