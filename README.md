# Hermitcraft Maps

The code behind the [Hermitcraft maps](https://maps.hermitcraft.dinip.pt/). The project is run by the community and is not affiliated with [Hermitcraft](https://hermitcraft.com/).

## Add or fix a marker

Use the [map](https://maps.hermitcraft.dinip.pt/). Pick the spot, describe it and sign in with Discord or GitHub to send it. A maintainer checks it before it shows on the map. Pull requests no longer change markers.

The live marker files are at `https://hc-cdn-cf.dinip.pt/seasonN/markers.json`, for example [season 11](https://hc-cdn-cf.dinip.pt/season11/markers.json). The [`backup-markers` branch](https://github.com/Dinip/hermitcraft/tree/backup-markers) has a daily copy, kept only for history. Editing it does not change the map.

Pull requests are welcome for code and for icons. Icons are 24x24 PNG files in `public/icons`.

## How it works

Astro site on Cloudflare Pages. Tiles and marker files are in R2.

- Markers are `seasonN/markers.json` in the tiles bucket. The map gets them from `https://hc-cdn-cf.dinip.pt/seasonN/markers.json`, without the API or database. This needs a CORS rule on the bucket that allows `GET` from any origin, and a Cloudflare cache rule that bypasses the cache for `/markers.json`, placed after the tiles rule. Locally the bucket is emulated, so the map uses `/api/markers/seasonN.json`.
- `functions/api/[[path]].js` handles sign-in, suggestions and approvals.
- D1 has one table, the approval queue. If it is down, the map still works.

## Run locally

```sh
corepack enable
pnpm install
cp wrangler.example.toml wrangler.toml
cp .dev.vars.example .dev.vars          # then set SESSION_SECRET
pnpm import-markers                     # copies the live markers to the emulated bucket
pnpm wrangler d1 execute local --local --file schema.sql
pnpm local                              # add --ip <address> to reach it from other devices
pnpm test
```

The API, R2 and D1 are emulated, so nothing touches production. "Test account" signs in as a visitor. "Test maintainer", in the box behind the site name, can approve.

## Deploy

Cloudflare Pages deploys `main`. All production settings are in the Pages dashboard. Do not commit a `wrangler.toml`, because it can override them.

- **Build:** `pnpm build`, with `dist` as the output directory.
- **Bindings:** `BUCKET` is the R2 bucket with the tiles and `DB` is the D1 database.

- **Maintainers:** list them in the `ADMINS` variable, separated by commas, as `github:<id>` or `discord:<id>`. People see their own id by clicking their name on the map after signing in.
- **Secrets:** production and preview each need the ones in `.dev.vars.example`, without `ADMINS` and `DEV_LOGIN`.
- **Sign-in apps:** the Discord app and the GitHub App each need `https://<host>/api/callback/discord` or `/github` as a callback URL. Use a GitHub App, because an OAuth App takes only one callback URL.
- **Database:** run `schema.sql` in the D1 console to create the table.

`pnpm preview:deploy` uploads the current files to https://redesign.hermitcraftstatic.pages.dev. Previews share the bucket and database with production, so approvals there are real. They do not count in the statistics.

In the Pages settings, keep automatic preview deployments off. A preview of any pushed branch would run that branch's code with access to the live bucket and database.

## Licence

The code is under the [MIT licence](LICENSE). The licence does not cover the Hermitcraft name, the player skins the icons are based on, or the map images.
