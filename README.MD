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

## 并发与兼容

默认无需配置。普通 Node.js、Docker 选用 `standard`；Vercel 入口或 `VERCEL=1` 选用 `vercel`。可用 `API_PROFILE=standard` 或 `API_PROFILE=vercel` 显式选择，再用下列正整数环境变量单独覆盖。变更后重启进程，非法配置会报错。

| 环境变量 | standard | vercel | 范围 |
| --- | ---: | ---: | --- |
| `API_MATCH_LIMIT` 匹配接口并发上限 | 1024 | 512 | 1–4096 |
| `API_SOURCE_LIMIT` 单源并发上限 | 96 | 64 | 1–256 |
| `API_CACHE_MIB` 匿名目录缓存预算（MiB） | 64 | 32 | 1–512 |

限制按进程内实例生效，不是站点总配额。小内存或共享上游的部署可下调。缓存按键、响应体和序列化响应头字节估算，不是进程内存上限；最多 2000 条，2 分钟过期，优先淘汰最近最少使用的条目。超过 512 KiB 的匿名成功响应只供本批等待者使用。匿名同地址 502/503/504 在 1 秒内仅复用状态码，不共享错误正文。不同实例不共享缓存、排队或熔断状态。

Vercel 的读写请求共用一个函数入口，不启用整函数的断连终止，也不配置整站 CDN 共享缓存。生产 Node.js 保持 24.x，避免宽泛的版本范围覆盖部署设置并自动切换主版本。游客注册在必要的启动配置刷新之后运行，独立的配置并行刷新。

- 先部署 API，验证后再更新播放器。旧客户端仍可单独指定 `source` 或使用自动匹配；旧服务忽略新参数时，播放器仍按原顺序尝试。两端都更新才会减少跨端往返。
- `/song/url/match` 的可选 `cascade` 指定首选源之后的顺序，服务端去重并补齐目录。批量结果附带 `attempted`、`complete`，命中时还返回实际 `source`。批量未命中为 HTTP 200、业务码 500，不缓存；旧式单源失败仍为 HTTP 500。未指定源时可用 `skip` 排除已尝试的源。
- 匹配接口超过并发上限时返回 HTTP 429 和 `Retry-After`。内部并行且不支持取消的 unm 另设 16 个任务的上限。排队最多 4.2 秒，单源执行最多 5 秒（unm 8 秒），整批最多 11.5 秒。无法取消的任务超时后仍占槽，直到实际结束。
- 连续三次网络故障、超时或上游 5xx，或一次上游 429，暂停该源 15 秒，再放一个请求探测。单曲无结果和用户取消不会触发熔断。接口未设置跨实例的全局配额，保护不能替代边缘限流。
- 仅对允许的匿名目录 GET 合并同时到达的相同请求；响应经过常规缓存检查才复用。带账号、写入、播放链接、带 Set-Cookie 的响应不共享。部署时不要给整站设置共享缓存。

## 回归

```sh
pnpm lint
pnpm docs:check
pnpm test:community
pnpm exec mocha -r intelli-espower-loader -t 60000 main.test.js --exit
```

CI 运行离线检查。完整的 `pnpm test` 还会访问真实服务，按需手动执行。

## 维护约定

- 第三方运行代码见 [vendor/unblockmusic-utils](vendor/unblockmusic-utils/UPSTREAM.md)。模块文件名构成 Aurora 日检目录。增删模块时同步更新 [按需加载清单](vendor/unblockmusic-utils/src/providers.js)，清单顺序决定自动匹配顺序。检查 Docker、Vercel 和 npm 包的文件清单，以及普通播放与匹配接口。
- 使用 [MFC](https://github.com/MFC-Creations/NeteaseCloudMusicApi) 作差异参考，逐项验证后引入。当前保留原游客身份、请求与音源选择策略。Zstd 兼容逻辑参考其 `b016304d`，仅在解码遇到意外 EOF 时补结束块后重试。
- Aurora 仓库负责公开 API 日检和音源检测、本仓库负责社区周报。部署前查看对应提交的 CI 和预览结果；版本发布由维护者决定，回退时选择上次验证过的部署及其锁文件。

### API 社区监控

[`api-community.yml`](.github/workflows/api-community.yml) 在本仓库默认分支运行（每周一北京时间 11:37 或手动）。用内置 `GITHUB_TOKEN` 比较 MFC 主分支、正式版、两个 npm 包版本以及默认分支锁文件中六个关键依赖的 GitHub 中危及以上公告。按 Aurora 使用的接口、公共逻辑和依赖分类。只更新本仓库内原有的机器人提醒，不自动合并代码。运行 `node scripts/api-community.mjs` 仅对比初始基线，不写 Issue。

首次切换：开启本仓库 Issues，先停用播放器的旧工作流并确认没有排队或运行中的旧任务，再把 Aurora-player #4 原帖转移到本仓库（不要复制或另建）。确认机器人作者、正文标记和待复核内容完整后，启用本工作流并手动运行一次。切换期间不要重跑播放器的历史周报。若须回退，先停新任务、等它结束，再将原帖转回并恢复旧流程。两边不要同时运行。

工作流不依赖转移后的编号。找不到唯一的机器人标记或进度损坏时会失败，不新建提醒。首次从原帖隐藏状态接续。无关提交只推进 `api-community-cursor` 附件（保留 30 天），附件缺失或过期时从原帖重查。某一项查询失败则保留对应进度，其他成功项仍可汇总。写入失败不提交新进度。

社区变更保留到人工关闭；新发现会重新打开原帖。仅纯依赖告警全部解除、各检查完整、两轮锁文件与公告复核一致且原帖无人跟进时自动关闭。已撤回公告不计入；查询截断、第二轮不一致或检查期间人工编辑不会触发自动关闭。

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
