// No API to enumerate? Discover pages by crawling the running site's own links.
// Best on a VPS / Hostinger (a long-running server); during `next build` the site is not up,
// so the crawl contributes nothing until the first sync after start.
import { crawlSource, createSitemap, routesSource } from '@huzaifa10x/dynamic-sitemap-service'
import routes from './sitemap.routes.mjs'

export const sitemap = createSitemap({
  baseUrl: 'https://example.com',
  sources: [
    routesSource(routes),
    crawlSource({
      origin: process.env.SITEMAP_VERIFY_ORIGIN || 'http://127.0.0.1:3000',
      exclude: ['/dashboard/**', '/cart', '/checkout/**'],
      maxPages: 5000,
      budgetMs: 60_000,
    }),
  ],
  // The crawl must not empty the sitemap when it cannot run (e.g. during a build).
  onSourceError: 'skip',
})
export default sitemap
