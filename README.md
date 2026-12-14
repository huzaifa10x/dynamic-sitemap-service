# dynamic-sitemap-service

A self-updating `/sitemap.xml` for any Next.js App Router project. Plug it in once; after that the sitemap
follows the site on its own:

- **Added** — new pages and new API records (cars, posts, services…) appear.
- **Removed** — deleted or unpublished records, and pages that 404, redirect or are `noindex`, disappear.
- **`lastmod`** — moves only when a record's timestamp or the page's content actually changed.

Works in JavaScript and TypeScript projects, on Vercel, a VPS with PM2, Hostinger Node.js hosting, and static
export. No runtime dependencies. Node.js ≥ 18.17.

## Quick start

In the root of a Next.js project:

```bash
npx github:huzaifa10x/dynamic-sitemap-service init --site https://your-domain.com
```

```bash
npm install
```

That creates `sitemap.config.mjs`, the `/sitemap.xml` route (plus a small stylesheet so it opens as a readable
table in a browser), an optional refresh endpoint, and adds a scan step to
the `dev` and `build` scripts. Add your API sources to `sitemap.config.mjs`, deploy, and open `/sitemap.xml`.

The full walkthrough — existing and new projects, each host — is in **[docs/GUIDE.md](docs/GUIDE.md)**.
Every option is in **[docs/REFERENCE.md](docs/REFERENCE.md)**. Ready-made configs are in **[examples/](examples)**.

## What a project ends up with

```
your-next-app/
├─ sitemap.config.mjs            ← the only file you edit: base URL, sources, rules
├─ sitemap.routes.mjs            ← generated list of static pages (commit it)
├─ app/sitemap.xml/route.js      ← 4 lines; serves /sitemap.xml with hourly ISR
├─ app/sitemap.css/route.js      ← makes the sitemap readable in a browser
├─ app/api/sitemap/refresh/      ← optional: "update now" webhook
└─ vendor/dynamic-sitemap-service/   ← the compiled package (or an npm/git dependency instead)
```

```js
// sitemap.config.mjs
import { apiSource, createSitemap, routesSource } from '@huzaifa10x/dynamic-sitemap-service'
import routes from './sitemap.routes.mjs'

export const sitemap = createSitemap({
  baseUrl: 'https://your-domain.com',
  sources: [
    routesSource(routes),                                   // static pages
    apiSource({                                             // "Load More" inventory, every batch
      name: 'cars',
      url: 'https://api.your-domain.com/v1/cars',
      pagination: { type: 'next-url', nextUrl: 'next_page_url' },
      map: (car) => car.published && { path: `/cars/${car.slug}`, updatedAt: car.updated_at },
    }),
  ],
  exclude: ['/dashboard/**', '/auth/**'],
  verify: true,                                             // drop 404 / redirect / noindex pages
})
```

```js
// app/sitemap.xml/route.js
import { createXmlRoutes } from '@huzaifa10x/dynamic-sitemap-service/next'
import { sitemap } from '../../sitemap.config.mjs'

export const revalidate = 3600
export const { GET } = createXmlRoutes(sitemap).index
```

## How it works

```
 sources ──► collect ──► filter ──► verify ──► diff vs snapshot ──► lastmod ──► snapshot ──► /sitemap.xml
 static routes           include/    404, redirect,  added / removed /   timestamps,  store
 API (all pages)         exclude     noindex,        modified            hash change
 crawler                             canonical
```

## This repository

```
src/
  index.ts      createSitemap(): caching, single-flight, serve-last-good-on-error
  engine.ts     one sync: collect → filter → verify → diff → lastmod → report
  sources.ts    routesSource, apiSource, crawlSource, staticSource
  paginate.ts   fetchAllPages(): the "Load More" loop and its guards
  inspect.ts    fetch one page like a crawler: status, redirect, noindex, canonical, content hash
  stores.ts     snapshot persistence: file, Upstash / Vercel KV, HTTP, memory, autoStore()
  xml.ts        <urlset> and <sitemapindex> builders
  next.ts       Next.js route handlers: refresh webhook, sitemap index for large sites
  scan.ts       static-route manifest from the app/ directory
  cli.ts        dynamic-sitemap init | scan | sync | generate
  types.ts      public types
dist/           compiled JavaScript + .d.ts — committed, so installs need no build step
test/           node:test suite against a mock backend
examples/       config files for common setups
docs/           GUIDE.md (step by step), REFERENCE.md (all options)
```

## Developing

```bash
npm install
```

```bash
npm test
```

`npm test` compiles `src/` to `dist/` and runs the suite. Commit `dist/` together with `src/`; CI fails when they
differ. To release, bump `version` in `package.json`, commit, and tag (`git tag v1.1.0 && git push --tags`);
projects update by re-running the `init` command or bumping the tag in their dependency.
