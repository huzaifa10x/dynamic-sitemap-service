# Reference

Everything the service does and every option, in one place. For installation see [GUIDE.md](GUIDE.md).

## Entry points

| Import | Contains |
| --- | --- |
| `@huzaifa10x/dynamic-sitemap-service` | `createSitemap`, sources (`routesSource`, `apiSource`, `crawlSource`, `staticSource`), `fetchAllPages`, stores, XML builders, types |
| `@huzaifa10x/dynamic-sitemap-service/next` | `createRefreshRoute`, `createXmlRoutes` (import `next/cache`, so only use inside a Next app) |
| `@huzaifa10x/dynamic-sitemap-service/scan` | `scanAppRoutes`, `writeRoutesManifest` |
| `dynamic-sitemap` (CLI) | `init`, `scan`, `sync`, `generate` |

`createSitemap(config)` returns:

| Method | |
| --- | --- |
| `handler()` | default export for Next's metadata route `app/sitemap.(js\|ts)`, if you prefer it over the route handlers; `handler({ id })` returns one chunk |
| `sync()` | run a full sync now, persist the snapshot, return the report |
| `urls()` | the current URL list (re-syncs when the snapshot is older than `minSyncIntervalMs`) |
| `xml()`, `chunkXml(id)`, `chunkCount()`, `generateSitemaps()` | XML output and chunking |
| `report()` | the report of the latest sync |

Create it once at module scope and reuse it.

## Pagination

| `pagination` | Stops when |
| --- | --- |
| `{ type: 'none' }` | after the single request |
| `{ type: 'page', param, start, sizeParam, size, totalPages, hasMore }` | empty batch, `hasMore` false, or `totalPages` reached |
| `{ type: 'offset', param, limitParam, limit, total }` | empty or short batch, or `total` reached |
| `{ type: 'cursor', param, cursor, hasMore }` | the response has no next cursor |
| `{ type: 'next-url', nextUrl }` | the response has no next URL (Laravel `next_page_url`, `links.next`) |
| `{ type: 'custom', next }` | your function returns null |

Selectors (`totalPages`, `cursor`, `nextUrl`, `items`…) are dot-paths into the JSON (`meta.next_cursor`) or functions.

The loop is all-or-nothing. It throws — rather than return a short list — on a failed request (after retries with
backoff), a URL or cursor seen twice, two identical consecutive batches (an API ignoring the page parameter),
`maxPages` (1000), `maxItems` (500 000) or `maxDurationMs` (120 s). A thrown source keeps its previous URLs, so an
API outage never empties the sitemap. `next-url` links are followed on the origin of the first request, because
APIs behind a proxy often return `http://` or internal hosts.

## What "automatic" means

**Added** — a URL a source reports for the first time is listed on the next sync.

**Removed** — a URL is dropped when
- its source no longer reports it (record deleted, or `map` returned nothing for a draft/inactive record), or
- verification finds it answers 404/410, redirects, carries `noindex` (meta tag or `X-Robots-Tag`), or declares a
  canonical pointing to a different path.

Things that never remove a URL: network errors, timeouts, 5xx, 429, 401/403 (bot protection), a failed source.
A source that loses more than half of its URLs in one sync is held for one extra sync before the removal is
accepted (`removalGuard`), since that is far more often a broken API than a real purge.

**lastmod** — the latest of:
1. the record's own timestamp (`updatedAt` from `map`, or the route manifest),
2. the page's `Last-Modified` header, when it is not simply "now",
3. the time a fingerprint changed between two syncs — the source hash (record or source files) or the hash of
   the page's visible text (title, description, `<main>`; scripts and markup are ignored so a redeploy alone
   changes nothing).

When none of those moved, the stored `lastmod` is kept. It is never set to the request time.

`dynamic-sitemap scan` gives static pages a timestamp too: it fingerprints each route's files and keeps the date in
`sitemap.routes.mjs`. When a fingerprint changes it takes the date of the last git commit touching the route
(if the tree is clean and the clone is complete), otherwise the scan time. Commit that file.

## Where the state lives

The snapshot is one small JSON document (about 300 bytes per URL). `autoStore()` — the default — chooses by environment:

| Condition | Store | Durable |
| --- | --- | --- |
| `SITEMAP_STATE_DIR` is set | file in that directory | yes |
| `KV_REST_API_URL` + `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | Upstash / Vercel KV over REST, under the key `sitemap:<host>` | yes |
| Vercel / Lambda / Netlify without the above | file in the OS temp dir | no |
| anything else (PM2, Hostinger, Docker…) | file in `<cwd>/.sitemap-state/` | yes |

You can also pass `store: fileStore({ dir })`, `upstashStore()`, `httpStore({ url, headers })` (one GET + PUT
endpoint on your own backend, or a presigned object), or any object with `load()` / `save()`.

What you lose without a durable store is narrower than it sounds, because most signals need no state:

| | Durable store | No durable store |
| --- | --- | --- |
| Add / remove from API data and routes | yes | yes |
| `lastmod` from record timestamps and the route manifest | yes | yes |
| `lastmod` from content hashes | yes | no — omitted rather than invented |
| Remembering a 404 / noindex verdict between syncs | yes | only what one sync can check within its budget |
| Keeping URLs through an API outage | yes | no — the sync fails and the host keeps serving the last good sitemap |

## Hosting

**Vercel.** `/sitemap.xml` is prerendered at build and regenerated in the background every `revalidate`
seconds (ISR); the result is cached at the edge. The function filesystem is read-only apart from an ephemeral
`/tmp`, so add an Upstash Redis / Vercel KV integration (two env vars, picked up automatically) if you want
hash-based `lastmod` and remembered verdicts. A build has no running site to verify against and — without a
durable store — no previous snapshot, so an API outage during a build fails the build (the previous deployment
stays live); use `onSourceError: 'skip'` if you prefer an incomplete sitemap over a failed build. Keep
`verify.budgetMs` under the function's max duration.

**VPS with PM2.** Same ISR behaviour, served by `next start`. State goes to `.sitemap-state/` in the app
directory; if your deploy replaces that directory (release folders, fresh clones), set
`SITEMAP_STATE_DIR=/var/lib/<app>/sitemap`. Writes are atomic, so PM2 cluster mode is safe. Set
`verify.origin` to `http://127.0.0.1:<port>` to verify against the local server instead of going out through
the CDN. A cron job can call the refresh route or `npm run sitemap:sync`.

**Hostinger Node.js.** Behaves like the PM2 case: a long-running `next start` with a writable disk. Redeploys
from git can recreate the app folder, so point `SITEMAP_STATE_DIR` at a folder outside it. The app may be
stopped when idle; the sitemap is then refreshed by the first request after the revalidation period.

**Static export (`output: 'export'`).** There is no server, so nothing can update between builds. Add
`export const dynamic = 'force-static'` to `app/sitemap.xml/route.js`; the sitemap is correct as of each build. To refresh
it without rebuilding the site, run `dynamic-sitemap generate --out out/sitemap.xml`
on a schedule (CI or cron) and upload the file. The refresh route is not available.

Details that hold everywhere:

- The sync uses the platform `fetch`, not Next's patched one, so API responses are never served from the Data
  Cache and the sitemap route stays static/ISR.
- Syncs are single-flight per process, and a snapshot younger than `minSyncIntervalMs` (60 s) is served without
  re-syncing, so `force-dynamic` setups and several workers do not hammer the API.
- If a sync fails and a snapshot exists, the last good sitemap is served and the error is logged.
- With `trailingSlash: true`, Next tags the route as `/sitemap.xml/`; the refresh route purges both spellings.

## Crawling

`verify` checks the URLs your sources report. `crawlSource()` discovers URLs by following internal `<a href>`
links from the home page, for sites with no API or manifest to enumerate:

```js
crawlSource({ origin: 'http://127.0.0.1:3000', exclude: ['/dashboard/**'], maxPages: 2000, budgetMs: 60_000 })
```

It needs the site to be running, so it contributes nothing during `next build`, and it only finds what is
linked: items behind a client-side "Load More" button are not links — list those with `apiSource`. A crawl cut
short by its budget keeps the pages it did not reach.

Verification is incremental: each sync checks never-seen URLs first, then the ones checked longest ago, until
`budgetMs` (20 s) runs out; the rest keep their previous verdict. `recheckAfterMs` spaces re-checks out.

## How it looks in a browser

Browsers do not pretty-print a sitemap that contains hreflang (`xhtml:link`) entries — they show it as one
run of text — and Chrome no longer supports XSL stylesheets. The route handlers therefore reference a CSS
stylesheet (`<?xml-stylesheet type="text/css" href="/sitemap.css"?>`) that lays the file out as a table:

```js
// app/sitemap.css/route.js
export const dynamic = 'force-static'
export const { GET } = createXmlRoutes(sitemap).stylesheet
```

Search engines ignore the stylesheet and read the same XML. `createXmlRoutes(sitemap, { stylesheet: false })`
leaves it out; `{ stylesheet: '/my.css' }` points at your own (the built-in one is exported as `SITEMAP_CSS`).
To get the browser's own collapsible XML tree instead ("This XML file does not appear to have any style
information…"), the file must have no stylesheet **and** no hreflang entries:

```js
export const { GET } = createXmlRoutes(sitemap, { stylesheet: false, hreflang: false }).index
```

hreflang then has to come from the pages' own `<link rel="alternate" hreflang>` tags (Next's
`alternates.languages` metadata), which search engines treat the same way.

Next's metadata route (`app/sitemap.js` + `sitemap.handler()`) still works but cannot attach a stylesheet.

## Large sites

One sitemap file may hold 50 000 URLs. Beyond `chunkSize` (45 000) add the chunk route; `/sitemap.xml` then serves a real
sitemap index at `/sitemap.xml` (something `generateSitemaps` does not do):

```js
// app/sitemap.xml/route.js
export const revalidate = 3600
export const { GET } = createXmlRoutes(sitemap).index

// app/sitemaps/[id]/route.js      → /sitemaps/0.xml, /sitemaps/1.xml …
export const revalidate = 3600
export const { GET } = createXmlRoutes(sitemap).chunk
```

`sitemap.generateSitemaps` and `sitemap.handler({ id })` are also available if you prefer Next's own
`/sitemap/[id].xml` files and submit them individually.

## Options

| Option | Default | |
| --- | --- | --- |
| `baseUrl` | — | Public origin. |
| `sources` | — | See above. Names must be unique and stable. |
| `trailingSlash` | `false` | Match `next.config`. |
| `include` / `exclude` | — | Globs (`*` one segment, `**` any depth), RegExps or functions on the path. |
| `rules` | — | `{ match, priority, changefreq }`, first match wins. Precedence: entry → rule → source → `defaults`. |
| `locales`, `defaultLocale` | — | `{ en: '/', ar: '/ar/' }` pairs URLs that exist under several prefixes with hreflang. |
| `transform` | — | Edit or drop (return null) any entry. |
| `verify` | `false` | `true` or `{ origin, concurrency, timeoutMs, budgetMs, recheckAfterMs, canonical, hash, userAgent, headers }`. |
| `store` | `autoStore()` | Snapshot persistence. |
| `onSourceError` | `'keep-previous'` | or `'skip'` / `'throw'`. |
| `removalGuard` | `{ maxRatio: 0.5, minPrevious: 10, confirmRuns: 2 }` | `false` to disable. |
| `firstSeen` | `'now'` | `lastmod` for a new URL with no timestamp; `'omit'` leaves it out. |
| `lastmodFormat` | `'datetime'` | or `'date'`. |
| `minSyncIntervalMs` | `60000` | |
| `chunkSize` | `45000` | |
| `onSync` | — | Receives the report: `{ total, added, removed, modified, excluded, failedSources, heldSources, … }`. |

## Environment variables

| Variable | Read by | |
| --- | --- | --- |
| `SITEMAP_STATE_DIR` | `autoStore()` | Folder for the snapshot file. |
| `KV_REST_API_URL` + `KV_REST_API_TOKEN`, or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | `autoStore()` | Use Upstash / Vercel KV as the store. |
| `SITEMAP_REFRESH_SECRET` | `createRefreshRoute` | Enables and protects the refresh endpoint. |
| `SITE_URL`, `SITEMAP_VERIFY`, `SITEMAP_VERIFY_ORIGIN` | the generated `sitemap.config.mjs` | Base URL override; `0` disables verification; where to fetch pages from. |
