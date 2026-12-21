# Aurora 使用的网易云音乐 API

基于 [NeteaseCloudMusicApiEnhanced/api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) 的维护分支。保留原作者和社区贡献者的 MIT 许可及署名。接口文档见 [public/docs/home.md](public/docs/home.md)。

## 本地运行

使用 Node.js 24.x 和 pnpm 9。CI 额外验证 Node.js 22 和 26 的兼容性。

```sh
git clone https://github.com/minori0721/api-enhanced.git
cd api-enhanced
pnpm install --frozen-lockfile
pnpm start
```

默认端口 3000，可用 HOST、PORT 覆盖。部署配置见 [.env.prod.example](.env.prod.example)。账号参数由调用端按需传递。

## 部署

Vercel 使用 [vercel.json](vercel.json) 和 [api/handler.js](api/handler.js)，静态资源由 `public/` 提供，其余请求转交 Express。生产 Node.js 主版本由 `package.json` 的 `engines.node` 固定。Docker 从当前检出构建：

```sh
docker build -t aurora-api .
docker run --rm -p 3000:3000 aurora-api
```

## 回归

```sh
pnpm lint
pnpm docs:check
pnpm exec mocha -r intelli-espower-loader -t 60000 main.test.js --exit
```

CI 运行离线检查。完整的 `pnpm test` 还会访问真实服务，按需手动执行。

## 维护约定

- 第三方运行代码见 [vendor/unblockmusic-utils](vendor/unblockmusic-utils/UPSTREAM.md)。模块文件名构成 Aurora 日检目录。增删模块时同步更新 [按需加载清单](vendor/unblockmusic-utils/src/providers.js)，清单顺序决定自动匹配顺序。检查 Docker、Vercel 和 npm 包的文件清单，以及普通播放与匹配接口。
- 使用 [MFC](https://github.com/MFC-Creations/NeteaseCloudMusicApi) 作差异参考，逐项验证后引入。当前保留原游客身份、请求与音源选择策略。Zstd 兼容逻辑参考其 `b016304d`，仅在解码遇到意外 EOF 时补结束块后重试。
- Aurora 仓库运行公开 API 日检和社区周报。部署前查看对应提交的 CI 和预览结果；版本发布由维护者决定，回退时选择上次验证过的部署及其锁文件。

## 主要功能特性

- 登录/注册/验证码
- 用户信息、歌单、动态、播放记录
- 歌曲、专辑、歌手、MV、歌词、评论、排行榜
- 搜索、推荐、私人 FM、签到、云盘
- 歌曲解锁（解灰）

### 致谢

原作者 [Binaryify/NeteaseCloudMusicApi](https://github.com/binaryify/NeteaseCloudMusicApi) 项目为本项目基础 (该项目在`npmjs`网站上仍持续维护, 但 github 仓库已不再更新)

感谢大佬们为逆向eapi, weapi, xeapi等加密算法所做的贡献

项目参考:

[trazyn/ieaseMusic](https://github.com/trazyn/ieaseMusic)

[listen1/listen1_chrome_extension](https://github.com/listen1/listen1_chrome_extension)

[chaunsin/netease-cloud-music](https://github.com/chaunsin/netease-cloud-music)

[folltoshe/netease-report-listen-song](https://github.com/folltoshe/netease-report-listen-song)

### SDK 生态

| 语言     | 作者                                          | 地址                                                                                       | 类型  |
|--------|---------------------------------------------|------------------------------------------------------------------------------------------|-----|
| Java   | [JackuXL](https://github.com/JackuXL)       | [NeteaseCloudMusicApi-SDK](https://github.com/JackuXL/NeteaseCloudMusicApi-SDK)          | 第三方 |
| Java   | [1015770492](https://github.com/1015770492) | [yumbo-music-utils](https://github.com/1015770492/yumbo-music-utils)      | 第三方 |
| Python | [盧瞳](https://github.com/2061360308)         | [NeteaseCloudMusic_PythonSDK](https://github.com/2061360308/NeteaseCloudMusic_PythonSDK) | 第三方 |
| Swift  | [Lincb522](https://github.com/Lincb522)  | [NeteaseCloudMusicApi-Swift](https://github.com/Lincb522/NeteaseCloudMusicAPI-Swift)     | 第三方 |
| Rust   | [SPlayer-Dev](https://github.com/splayer-dev)  | [ncm-api-rs](https://github.com/SPlayer-Dev/ncm-api-rs)     | 第三方 |


### 依赖此项目的优秀开源项目

- [qier2222/YesPlayMusic](https://github.com/qier222/YesPlayMusic)

- [Yueby/music-together](https://github.com/Yueby/music-together)

- [chthollyphlie/folia-major](https://github.com/chthollyphile/folia-major)

## License

[MIT License](LICENSE)
