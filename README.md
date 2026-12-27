# Hermitcraft Maps

The code behind [maps.hermitcraft.dinip.pt](https://maps.hermitcraft.dinip.pt/), with 3D and top-down maps of every Hermitcraft season. The community runs this project. It is not affiliated with [Hermitcraft](https://hermitcraft.com/).

## Add or fix a marker

Do it on the [map](https://maps.hermitcraft.dinip.pt/), not in this repo. Pick the spot, describe it, then sign in with Discord or GitHub to send it. A maintainer checks it before it shows on the map.

The live markers are at `https://hc-cdn-cf.dinip.pt/seasonN/markers.json`, for example [season 11](https://hc-cdn-cf.dinip.pt/season11/markers.json). The [`backup-markers` branch](https://github.com/Dinip/hermitcraft/tree/backup-markers) is only a daily backup of them. Editing it does not change the map.

## Contribute code or icons

Open a pull request. GitHub runs the tests and the build on it.

Icons are 24x24 PNG files in `public/icons`. To add a hermit to the suggestion form, name the icon after them, like `grian.png`, and add them to `HERMITS` in `src/scripts/hermits.js`. Shared builds need no icon of their own, because the map combines the faces.

For questions or ideas, [open an issue](https://github.com/Dinip/hermitcraft/issues) or join the [Discord](https://discord.gg/YQ5ctu5xXw).

## Run it locally

You need Node 22.19 or newer.

```sh
corepack enable
pnpm install
cp wrangler.example.toml wrangler.toml
cp .dev.vars.example .dev.vars          # then set SESSION_SECRET to 16 characters or more
pnpm import-markers                     # copies the live markers to the local bucket
pnpm wrangler d1 execute local --local --file schema.sql
pnpm local                              # builds the site and serves it with the API
```

The bucket and database are emulated, so nothing you do changes the live map. Map tiles still come from the live server.

To try suggestions, sign in with "Test account". To approve them, click the logo, then "Test maintainer".

Run `pnpm test` to test the API and the icon names. After changing the site, run `pnpm local` again to rebuild it.

## How it works

The site is built with Astro and Leaflet, and runs on Cloudflare Pages.

- **Tiles and markers** are in an R2 bucket. The map reads both from the bucket's public address, so it works even if the API or database is down.
- **The API**, in `functions/api/[[path]].js`, handles sign-in, suggestions and approvals. Approving a suggestion updates that season's `markers.json`.
- **The database**, on D1, holds the suggestions. `schema.sql` creates its only table.

## Deployment

Cloudflare Pages deploys `main`. Its settings are in the Pages dashboard, so do not commit a `wrangler.toml`, which can override them.

| Setting | Value |
| --- | --- |
| Build command | `pnpm build` |
| Build output directory | `dist` |
| `BUCKET` | Binding to the R2 bucket |
| `DB` | Binding to the D1 database |
| `ADMINS` | Maintainers, as `github:<id>` or `discord:<id>`, separated by commas |
| Secrets | The rest of `.dev.vars.example`, except `DEV_LOGIN` |

- To find your ID for `ADMINS`, sign in and click your name on the map.
- The Discord app needs the callback URL `https://<host>/api/callback/discord`, and the GitHub App needs `https://<host>/api/callback/github`.
- The bucket needs a CORS rule that allows `GET` from any origin. It also needs a cache rule that bypasses the cache for `/markers.json`, placed after the rule for tiles.
- Keep preview deployments off, or give them their own bucket and database. Otherwise, code from any branch pushed here can change the live data.

## Licence

The code is under the [MIT licence](LICENSE). It does not cover the Hermitcraft name, the player skins used in the icons, or the map images.
