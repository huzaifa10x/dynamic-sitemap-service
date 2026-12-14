# More than 45 000 URLs

One sitemap file may hold 50 000 URLs. Serve a sitemap index instead — keep the
`/sitemap.xml` route that `init` created and add the chunk route:

```js
// app/sitemap.xml/route.js
import { createXmlRoutes } from '@huzaifa10x/dynamic-sitemap-service/next'
import { sitemap } from '../../sitemap.config.mjs'

export const revalidate = 3600
export const { GET } = createXmlRoutes(sitemap).index
```

```js
// app/sitemaps/[id]/route.js   → /sitemaps/0.xml, /sitemaps/1.xml, …
import { createXmlRoutes } from '@huzaifa10x/dynamic-sitemap-service/next'
import { sitemap } from '../../../sitemap.config.mjs'

export const revalidate = 3600
export const { GET } = createXmlRoutes(sitemap).chunk
```

`/sitemap.xml` is a plain `<urlset>` while the site is small and becomes a `<sitemapindex>` on its own
once it passes `chunkSize`.
