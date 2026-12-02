<h1 align="center">Tank Trouble 2</h1>

<p align="center"><strong>部署在 Cloudflare Workers 上的浏览器坦克迷宫游戏。</strong><br>可以单人挑战电脑，也可以和朋友共用一台电脑，最多四人同玩。</p>

<p align="center">
  <a href="https://developers.cloudflare.com/workers/"><img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&amp;logoColor=white"></a>
  <a href="https://developers.cloudflare.com/d1/"><img alt="Cloudflare D1" src="https://img.shields.io/badge/Database-D1-F38020"></a>
  <a href="https://developers.cloudflare.com/turnstile/"><img alt="Cloudflare Turnstile" src="https://img.shields.io/badge/Verification-Turnstile-F38020"></a>
  <a href="LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/License-MIT-2ea44f"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong><br>
  <a href="https://game6.lily.lat/"><strong>▶ 在线演示（game6.lily.lat）</strong></a> · <a href="#部署到-cloudflare">部署指南</a> · <a href="https://github.com/jacklilyhello/CF-tank-trouble-2/issues">问题反馈</a>
</p>

![Tank Trouble 2 游戏首页，展示四种本地游玩模式](docs/images/game-menu.png)

## 游戏玩法

驾驶坦克穿越迷宫，利用墙壁反弹炮弹，还可以拾取特殊武器。

- 选择 **1 Player** 挑战电脑坦克，或选择 **2–4 Player** 和朋友共用键盘对战。每位玩家按自己的开火键准备。
- 在 **帮助与设置** 中查看或修改每位玩家的按键。点击 **全屏** 可以扩大游戏画面。
- **排行榜** 按游客的单人模式累计胜场排名。每场符合计分条件的胜利加一分。只要 Cookie 仍在，同一浏览器就会沿用你的游客身份。
- 首页功能按钮、帮助与设置、排行榜和开局验证会根据浏览器的首选语言显示。首选语言为中文时显示中文，其他情况默认显示英文。

## 技术栈

| 组件 | 用途 |
| --- | --- |
| HTML、CSS 和 JavaScript | 运行 Tank Trouble 2 V10.9 游戏和前端界面 |
| [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) | 提供网页、脚本、图片、字体和音效 |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/) | 通过 `/api/` 提供对局和排行榜服务 |
| [Cloudflare D1](https://developers.cloudflare.com/d1/) | 保存游客身份、对局记录和排行榜积分 |
| [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) | 启用后在对局开始时验证玩家 |

随附的浏览器游戏也保留了对 Google Play Games、Firebase 数据库和身份验证、Scirra 信令以及 Google STUN 的集成。

## 部署到 Cloudflare

1. Fork 本仓库，在自己的 Cloudflare 账号中创建 Worker 和 D1 数据库。在 [`wrangler.jsonc`](wrangler.jsonc) 中将 `name` 设为 Worker 的名称，并修改 `DB` 绑定的数据库名称和 ID。如果开启预览构建，也需更新 `previews` 下的数据库绑定。
2. 在 [`worker/index.mjs`](worker/index.mjs) 中，将对局服务允许的 `game6.lily.lat` 替换为自己的游戏域名。如果预览部署也需要对局服务，请按自己的 Worker 预览地址调整 `previewHost` 匹配规则。
3. 如需开局验证，为游戏域名创建一个 [Turnstile 小组件](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)。将公开站点密钥填入 `wrangler.jsonc` 的 `TURNSTILE_SITE_KEY`，将私有密钥保存为 Worker 的 [`TURNSTILE_SECRET`](https://developers.cloudflare.com/workers/configuration/secrets/)。验证默认启用，将运行时变量 `TURNSTILE_ENABLED` 设为字符串 `false` 即可关闭小组件。
4. 在仓库目录中登录 Wrangler，并在对外提供游戏服务前将 `migrations/` 中的 [SQL 迁移应用到 D1](https://developers.cloudflare.com/d1/wrangler-commands/#d1-migrations-apply)。

   ```sh
   npx wrangler login
   npx wrangler d1 migrations apply DB --remote
   ```

5. 进入 Worker 的 **Settings → Builds**，在 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) 中连接 Fork 后的仓库，使用以下配置。

   | 设置 | 值 |
   | --- | --- |
   | 生产分支 | `main` |
   | 根目录 | 仓库根目录 |
   | 构建命令 | `node scripts/prepare-assets.mjs` |
   | 部署命令 | `npx wrangler deploy` |

   构建会将游戏的公开文件写入 `dist/`，并在 `/version.json` 记录部署对应的提交。为 Worker 添加[自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)后，通过 HTTPS 打开游戏。

## 致谢

感谢 Tank Trouble 的原作者、玩家和协助保留浏览器版本的朋友们。游戏数据和引擎来自 [gameinclassroom 的快照](https://github.com/gameinclassroom/tank-trouble-2/tree/9141f35edca0028c81ccd02b3ed7e9c01ca2b497)，部分美术资源、视频、图标和网页应用清单来自 [hsinidev 的快照](https://github.com/hsinidev/tank-trouble-2/tree/1d455621189d21d65fc436a9c21abd9db0354fa0)，追踪导弹音效来自[原版游戏站点](https://tanktrouble.org/play/)的对应版本。本 Cloudflare 版本由 [lily](https://www.lily.lat/) 维护。

## 许可证

本项目原创的代码和文档采用 [MIT 许可证](LICENSE)。随附的游戏及第三方资源遵循各自适用的条款。仓库内附有 [Lato](fonts/Lato-OFL.txt)、[Source Sans Pro](fonts/Source-Sans-OFL.txt)、[Noto Sans SC](fonts/Noto-Sans-SC-OFL.txt) 和 [Noto Sans Math](fonts/Noto-Sans-Math-OFL.txt) 的字体许可证。
