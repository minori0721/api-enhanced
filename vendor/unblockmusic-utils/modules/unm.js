// v0.28 creates child loggers on import and logs signed URLs on success.
// Silence only this dependency before its providers are loaded.
const { logger } = require('@unblockneteasemusic/server/src/logger');
logger.level = 'silent';
const match = require('@unblockneteasemusic/server');

/** * 通过unm音源获取音乐URL
 * @param {string} id - 网易云音乐歌曲ID
 * @returns {string|null} 音乐URL或null
 */

module.exports = {
    async unm(id) {
        const sources = ['pyncmd', 'bodian', 'qq'];
        const response = await match(id, sources);
        if (response && response.url) {
            return response.url;
        }
        return null;
    }
}
