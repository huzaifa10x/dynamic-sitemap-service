# Step-by-step guide

How to add the sitemap service to any Next.js App Router project — existing or new, JavaScript or TypeScript —
and what to set on each host.

## 1. Add it to a project

Run this in the project root (the folder with `package.json` and `app/` or `src/app/`):

```bash
npx github:huzaifa10x/dynamic-sitemap-service init --site https://your-domain.com
```

```bash
npm install
```

`init` detects TypeScript (`tsconfig.json`), `src/app`, `trailingSlash` and `output: 'export'`, then:

| It does | Why |
| --- | --- |
| copies the compiled package to `vendor/dynamic-sitemap-service/` and adds it as a `file:` dependency | the deploy needs no token, registry or access to this private repo — it works the same on Vercel, PM2 and Hostinger |
| creates `sitemap.config.mjs` | the one file you edit |
| creates `app/sitemap.xml/route.(js\|ts)` | serves `/sitemap.xml` |
| creates `app/sitemap.css/route.(js\|ts)` | stylesheet that makes the sitemap readable in a browser |
| creates `app/api/sitemap/refresh/route.(js\|ts)` | optional "update now" endpoint (skipped for static export) |
| prefixes the `dev` and `build` scripts with `dynamic-sitemap scan` | keeps the list of static pages current |
| writes `sitemap.routes.mjs` and ignores `.sitemap-state/` in git | static-page manifest; runtime state |

Existing files are never overwritten. `--force` regenerates the routes (and replaces an older `app/sitemap.js`
with the route handler); `sitemap.config.mjs` is never touched. Commit everything it created,
including `vendor/` and `sitemap.routes.mjs`.

**Other ways to install** — use `init --no-vendor` after either of these:

- Git dependency (needs the repo to be public, or git credentials on every machine that installs):
  `npm install github:huzaifa10x/dynamic-sitemap-service#v1.2.0`
- GitHub Packages: `npm publish` from this repo, then in each project an `.npmrc` with
  `@huzaifa10x:registry=https://npm.pkg.github.com` and `//npm.pkg.github.com/:_authToken=${NPM_TOKEN}`, with
  `NPM_TOKEN` (a token with `read:packages`) set on every host.

**Updating** a vendored project to a newer version: run the same `npx … init` command again and commit.

## 2. Clean up what was there before

- Delete `public/sitemap.xml` (and `public/sitemap_index.xml`). Next will not build while a public file shadows
  `app/sitemap`.
- Remove `next-sitemap` and its `postbuild` script if the project used it.
- Make sure `robots.txt` points at `https://your-domain.com/sitemap.xml`.

## 3. Describe where the URLs come from

Open `sitemap.config.mjs`.

1. **`baseUrl`** — the public origin. **`trailingSlash`** — same value as `next.config`.
2. **Static pages** — `routesSource(routes)` already lists every `page.*` that is not under a dynamic segment.
3. **Dynamic pages** — add one `apiSource` per collection. Pick the pagination style your API uses:

   | Your API | `pagination` |
   | --- | --- |
   | returns everything at once | omit it |
   | `?page=2`, with a page count or "has more" flag | `{ type: 'page', totalPages: 'meta.last_page' }` or `{ type: 'page', hasMore: 'has_more' }` |
   | `?offset=100&limit=100` | `{ type: 'offset', limit: 100, total: 'total' }` |
   | returns a cursor for the next batch | `{ type: 'cursor', cursor: 'meta.next_cursor' }` |
   | returns the URL of the next batch (Laravel) | `{ type: 'next-url', nextUrl: 'next_page_url' }` |

   `map` turns one record into its URL. Return nothing for records that should not be listed (drafts, inactive),
   and pass the record's timestamp as `updatedAt`:

   ```js
   map: (car) => car.status === 1 && { path: `/cars/${car.slug}`, updatedAt: car.updated_at },
   ```

4. **`exclude`** — private areas: dashboards, auth, checkout.
5. **`verify`** — leave on. It is the safety net that removes pages which 404, redirect or are `noindex`,
   whatever the API says.

See [`examples/`](../examples) for complete configs and [REFERENCE.md](REFERENCE.md) for every option.

TypeScript projects use the same `sitemap.config.mjs`; it is type-checked through `// @ts-check` and imports
cleanly from `app/sitemap.ts` (Next's default `tsconfig` has `allowJs: true`). If you prefer a
`sitemap.config.ts`, rename it and update the two imports — but the `sync` / `generate` CLI commands then need
Node ≥ 22.18 to load it.

## 4. Check it locally

```bash
npm run build
```

```bash
npm start
```

Open `http://localhost:3000/sitemap.xml`. The build log prints a line such as
`[sitemap] sync: 412 URLs (+412 added, -0 removed, ~0 modified, 0 excluded)`.

During a build the site is not running, so page verification is skipped (logged, harmless) and happens on the
first refresh after start.

## 5. Deploy

### Vercel

1. Push; Vercel runs `npm run build`, which scans and prerenders the sitemap. It is then regenerated in the
   background at most once per `revalidate` period (ISR).
2. Recommended: add an **Upstash Redis** (or Vercel KV) integration to the project. It sets
   `KV_REST_API_URL` / `KV_REST_API_TOKEN`, which the service picks up by itself. One database can serve all
   your sites — each uses its own key.
3. Optional: set `SITEMAP_REFRESH_SECRET` to enable the refresh endpoint.

Without step 2 the sitemap still adds and removes URLs and still has correct `lastmod` from API timestamps and
the route manifest; only hash-based `lastmod` and remembered verification verdicts need the store
(see [REFERENCE.md](REFERENCE.md#where-the-state-lives)).

### VPS with PM2

1. `npm ci && npm run build`, then `pm2 start npm --name site -- start` as usual.
2. Set in the PM2 environment (ecosystem file):
   - `SITEMAP_STATE_DIR=/var/lib/<site>/sitemap` — a folder your deploys do not replace
   - `SITEMAP_VERIFY_ORIGIN=http://127.0.0.1:<port>` — verify against the local server, not through the CDN
   - `SITEMAP_REFRESH_SECRET=<random string>`
3. Optional cron, for sites with little traffic (ISR only regenerates when someone requests the sitemap):

   ```bash
   */30 * * * * curl -fsS -X POST https://your-domain.com/api/sitemap/refresh -H "Authorization: Bearer <secret>" > /dev/null
   ```

Cluster mode is fine: snapshot writes are atomic.

### Hostinger Node.js

1. In hPanel's Node.js app settings use build command `npm run build` and start command `npm start`.
2. Add environment variables: `SITEMAP_STATE_DIR` pointing to a folder outside the app directory (redeploys can
   recreate the app folder), and `SITEMAP_REFRESH_SECRET`.
3. The app may be stopped while idle; the sitemap is then refreshed by the first request after the
   revalidation period. An hPanel cron job calling the refresh endpoint (same `curl` as above) keeps it fresh.

### Static export (`output: 'export'`)

`init` generates `app/sitemap.xml/route.js` with `dynamic = 'force-static'`, so every build writes a correct
`out/sitemap.xml`. Nothing can change between builds without a server; see
[`examples/static-export.md`](../examples/static-export.md) for refreshing it on a schedule.

## 6. Keep it fresh

Three mechanisms, use any combination:

| Mechanism | Latency | Setup |
| --- | --- | --- |
| ISR (`export const revalidate = 3600` in `app/sitemap.xml/route`) | up to the revalidate period, on the next request | none |
| Refresh endpoint called by your backend when content is saved | seconds | `SITEMAP_REFRESH_SECRET` + one HTTP call from the backend |
| Cron calling the refresh endpoint or `npm run sitemap:sync` | your schedule | a cron entry |

```bash
curl -X POST https://your-domain.com/api/sitemap/refresh -H "Authorization: Bearer $SITEMAP_REFRESH_SECRET"
```

The response is the diff: `{ "total": 412, "added": [...], "removed": [...], "modified": [...], "excluded": [...] }`.

## 7. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Build fails: *conflicting public file and page file* | Delete `public/sitemap.xml`. |
| Build fails: *Sitemap source "x" failed and there is no previous snapshot* | The API was unreachable during the build and there is nothing to fall back on. Fix the API/URL, or set `onSourceError: 'skip'` to publish without that source. |
| URLs are on `your-domain.com` / `example.com` | `baseUrl` was never set. Put the real domain in `sitemap.config.mjs` (or the `SITE_URL` env var). |
| Dynamic pages are missing or 404 when clicked | The `path` returned by `map` must be the URL of the page in `app/` (`app/car-brands/[slug]` → `/car-brands/${slug}`), and the field must be the one the page links with. |
| A page is missing | Call the refresh endpoint and read `excluded` in the response: it names the reason (`gone`, `redirect`, `noindex`, `canonical`). `canonical` means the page declares a different URL as canonical. |
| A deleted item is still listed | It is removed at the next sync; call the refresh endpoint. If a source lost more than half its URLs at once, the removal is held for one sync on purpose. |
| `lastmod` missing on some URLs | The URL has no timestamp and no durable store is configured (typical on Vercel without KV). |
| Everything has today's date after first install | Expected once for URLs without their own timestamp: the first sync is the baseline. |
| Refresh endpoint returns 503 | `SITEMAP_REFRESH_SECRET` is not set. |
| Log: *verification skipped: … unreachable* | Normal during a build. At runtime, check `SITEMAP_VERIFY_ORIGIN`. |
| pnpm: `dynamic-sitemap: command not found` | Run `pnpm install` after `init`. |
