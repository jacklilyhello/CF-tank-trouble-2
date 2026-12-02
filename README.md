# CF-tank-trouble-2
game name tank trouble 2 to cloudflare

This repository contains the browser release of Tank Trouble 2 V10.9. The menu, four-player keyboard settings and public leaderboard are available before starting a match. Choosing a mode starts a Turnstile check. Press each player's configured fire key to ready up. The settings panel shows the game version, while `/version.json` identifies the deployed Git commit.

The page is published by [𝒍𝒊𝒍𝒚](https://www.lily.lat/).

## Match service

The project Worker serves `/api/*` and delegates game files to Workers Static Assets. It verifies Turnstile through Siteverify and ties each limited-duration match to a guest cookie, hostname and player count. An anonymous guest keeps the same leaderboard identity across visits on the same hostname while the cookie is present. Each settled human win in the original solo mode adds one point.

The `DB` binding uses the project's `tank-trouble-2-game` D1 database. Apply the SQL migrations under `migrations/` to this database before serving the API. The runtime chooses the production or preview leaderboard from the request hostname. The widget's public key is configured as `TURNSTILE_SITE_KEY`. Set `TURNSTILE_SECRET` in Cloudflare Secrets for the intended environment and authorize its exact hostnames on the widget.

Cloud acceptance can use the named preview with `?verification=test` when its separate `PREVIEW_TURNSTILE_TEST_SECRET` holds the official Cloudflare test secret. This uses a separate guest cookie and score namespace. Ordinary preview visits use the project's real widget.

## Game assets

The Chinese menus and the title link use locally hosted subsets of Noto Sans SC and Noto Sans Math. The game includes the licenses for [Noto Sans SC](fonts/Noto-Sans-SC-OFL.txt) and [Noto Sans Math](fonts/Noto-Sans-Math-OFL.txt).

The game data and engine come from the [gameinclassroom snapshot](https://github.com/gameinclassroom/tank-trouble-2/tree/9141f35edca0028c81ccd02b3ed7e9c01ca2b497). Additional artwork, videos, icons and the web app manifest come from the [hsinidev snapshot](https://github.com/hsinidev/tank-trouble-2/tree/1d455621189d21d65fc436a9c21abd9db0354fa0). The game uses local fonts and a local signalling-server directory. The four game services are Google Play Games, Firebase Database and Authentication, Scirra signalling, and Google STUN. Turnstile is loaded separately by the site entry point. Local round scores, saved profiles and network transport checks remain part of gameplay.

The site configures the Google Play client to disable optional performance, API usage and error reporting before the game starts.

The [homing missile sound](https://tanktrouble.org/play/media/homing%20missle.ogg) was recovered from the matching game build. The M4A files are AAC conversions of the eight OGG effects. The 114 px and 256 px icons use the supplied tank artwork on a transparent square canvas.
