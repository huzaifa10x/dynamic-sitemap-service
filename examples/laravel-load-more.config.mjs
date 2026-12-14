// Inventory behind a "Load More" button, backed by a Laravel API that returns
// { data: [...], next_page_url: "…?page=2" | null }. Two languages with hreflang.
import { apiSource, createSitemap, routesSource } from '@huzaifa10x/dynamic-sitemap-service'
import routes from './sitemap.routes.mjs'

const API = process.env.API_URL || 'https://api.example.com'

export const sitemap = createSitemap({
  baseUrl: 'https://example.com',
  trailingSlash: true,
  sources: [
    routesSource(routes),
    apiSource({
      name: 'cars',
      url: `${API}/api/v1/cars`,
      pagination: { type: 'next-url', nextUrl: 'next_page_url' },
      map: (car) =>
        car.status === 1 && [
          { path: `/cars/${car.slug}/`, updatedAt: car.updated_at },
          { path: `/ar/cars/${car.slug_ar || car.slug}/`, updatedAt: car.updated_at },
        ],
      priority: 0.9,
      changefreq: 'daily',
    }),
  ],
  exclude: [/^\/(ar\/)?(auth|dashboard|payment)(\/|$)/],
  locales: { en: '/', ar: '/ar/' }, // same path under both prefixes → linked automatically
  defaultLocale: 'en',
  verify: { budgetMs: 8000 },
})
export default sitemap
