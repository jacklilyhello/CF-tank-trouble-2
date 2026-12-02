<h1 align="center">Tank Trouble 2</h1>

<p align="center"><strong>A browser tank maze game on Cloudflare Workers.</strong><br>Play solo or share a keyboard with up to four players.</p>

<p align="center">
  <a href="https://developers.cloudflare.com/workers/"><img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&amp;logoColor=white"></a>
  <a href="https://developers.cloudflare.com/d1/"><img alt="Cloudflare D1" src="https://img.shields.io/badge/Database-D1-F38020"></a>
  <a href="https://developers.cloudflare.com/turnstile/"><img alt="Cloudflare Turnstile" src="https://img.shields.io/badge/Verification-Turnstile-F38020"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-2ea44f"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README_zh.md">简体中文</a><br>
  <a href="https://game6.lily.lat/"><strong>▶ Live Demo (game6.lily.lat)</strong></a> · <a href="#deploy-to-cloudflare">Deployment</a> · <a href="https://github.com/jacklilyhello/CF-tank-trouble-2/issues">Issues</a>
</p>

![Tank Trouble 2 home screen showing the four local play modes](docs/images/game-menu-en.jpg)

## Play

Drive through the maze, bounce shots off walls, and pick up special weapons as you play.

- Choose **1 Player** to face a computer-controlled tank, or **2–4 Player** to play together on one keyboard. Press each player's fire key to ready up.
- Open **Help & Settings** to see or change the keyboard controls for each player. Use **Fullscreen** to expand the play area.
- Open the **Leaderboard** to see guests ranked by cumulative solo wins. Each eligible solo win adds one point to your guest score. The site remembers your guest identity in the same browser while its cookie is present.
- The menu controls, settings, leaderboard and match verification use Chinese when the browser's preferred language is Chinese. They use English by default.

## What runs on Cloudflare

| Component | Role |
| --- | --- |
| HTML, CSS and JavaScript | The Tank Trouble 2 V10.9 game and front-end interface |
| [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) | Serves game pages, scripts, images, fonts and audio |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/) | Serves the match and leaderboard API under `/api/` |
| [Cloudflare D1](https://developers.cloudflare.com/d1/) | Stores guest identities, match records and leaderboard scores |
| [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) | Verifies players at match start when enabled |

The bundled browser game also contains integrations for Google Play Games, Firebase Database and Authentication, Scirra signalling and Google STUN.

## Deploy to Cloudflare

1. Fork this repository. In your Cloudflare account, create a Worker and a D1 database. In [`wrangler.jsonc`](wrangler.jsonc), set `name` to the Worker name and point the `DB` binding to your database name and ID. Update the database in the `previews` section as well if you enable preview builds.
2. Replace `game6.lily.lat` in the hostname check in [`worker/index.mjs`](worker/index.mjs) with your own game hostname. If you want the match API on preview deployments, adapt the `previewHost` pattern to your own Worker preview URLs.
3. For match verification, create a [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) for your game hostname. Set `TURNSTILE_SITE_KEY` to its public site key in `wrangler.jsonc` and add the widget's secret to the Worker as [`TURNSTILE_SECRET`](https://developers.cloudflare.com/workers/configuration/secrets/). The runtime setting `TURNSTILE_ENABLED` defaults to enabled and accepts the string `false` to disable the widget.
4. Sign in to Wrangler from your checkout and [apply the SQL migrations](https://developers.cloudflare.com/d1/wrangler-commands/#d1-migrations-apply) in `migrations/` to D1 before serving the game.

   ```sh
   npx wrangler login
   npx wrangler d1 migrations apply DB --remote
   ```

5. In your Worker’s **Settings → Builds**, connect your fork to [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) and use the following settings.

   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Root directory | Repository root |
   | Build command | `node scripts/prepare-assets.mjs` |
   | Deploy command | `npx wrangler deploy` |

   The build writes the public game files to `dist/` and records the deployed commit in `/version.json`. Add your game hostname as a [Worker Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), then open it over HTTPS.

## Acknowledgements

Thanks to the original Tank Trouble creators, the players and everyone who helped preserve the browser release. The game data and engine come from the [gameinclassroom snapshot](https://github.com/gameinclassroom/tank-trouble-2/tree/9141f35edca0028c81ccd02b3ed7e9c01ca2b497). Additional artwork, videos, icons and the web app manifest come from the [hsinidev snapshot](https://github.com/hsinidev/tank-trouble-2/tree/1d455621189d21d65fc436a9c21abd9db0354fa0). The [original game site](https://tanktrouble.org/play/) provided the matching homing missile sound. This Cloudflare edition is maintained by [lily](https://www.lily.lat/).

## License

The original code and documentation contributed by this project are available under the [MIT License](LICENSE). The bundled game and third-party assets remain subject to their respective terms. The font notices for [Lato](fonts/Lato-OFL.txt), [Source Sans Pro](fonts/Source-Sans-OFL.txt), [Noto Sans SC](fonts/Noto-Sans-SC-OFL.txt) and [Noto Sans Math](fonts/Noto-Sans-Math-OFL.txt) are included in the repository.
