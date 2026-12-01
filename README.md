# CF-tank-trouble-2
game name tank trouble 2 to cloudflare

This repository contains the static browser release of Tank Trouble 2 V10.9. Serve the root over HTTP or HTTPS and open `index.html`. Choose a local mode for one to four players and check its controls before entering the maze.

The page is published by [𝒍𝒊𝒍𝒚](https://www.lily.lat/). Its entry point loads the Cloudflare Turnstile client script asynchronously. This PR includes the script-loading stage only. Enforcing a challenge on a future protected endpoint requires a sitekey and server-side token validation.

## Game assets

The game data and engine come from the [gameinclassroom snapshot](https://github.com/gameinclassroom/tank-trouble-2/tree/9141f35edca0028c81ccd02b3ed7e9c01ca2b497). Additional artwork, videos, icons and the web app manifest come from the [hsinidev snapshot](https://github.com/hsinidev/tank-trouble-2/tree/1d455621189d21d65fc436a9c21abd9db0354fa0). The game uses local fonts and a local signalling-server directory. The four game services are Google Play Games, Firebase Database and Authentication, Scirra signalling, and Google STUN. Turnstile is loaded separately by the site entry point. Local round scores, saved profiles and network transport checks remain part of gameplay.

The site configures the Google Play client to disable optional performance, API usage and error reporting before the game starts.

The [homing missile sound](https://tanktrouble.org/play/media/homing%20missle.ogg) was recovered from the matching game build. The M4A files are AAC conversions of the eight OGG effects. The 114 px and 256 px icons use the supplied tank artwork on a transparent square canvas.
