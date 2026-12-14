# Static export (`output: 'export'`)

There is no server, so the sitemap can only change when something regenerates it.

`app/sitemap.xml/route.js` (and the same with `.stylesheet` in `app/sitemap.css/route.js`):

```js
import { createXmlRoutes } from '@huzaifa10x/dynamic-sitemap-service/next'
import { sitemap } from '../../sitemap.config.mjs'

export const dynamic = 'force-static'
export const { GET } = createXmlRoutes(sitemap).index
```

Every `next build` writes an up-to-date `out/sitemap.xml`. To refresh it between builds, run this on a
schedule (GitHub Actions, cron) and upload the file:

```bash
npx dynamic-sitemap generate --out out/sitemap.xml
```

Point `SITEMAP_STATE_DIR` at a folder your CI caches between runs if you rely on hash-based `lastmod`.
