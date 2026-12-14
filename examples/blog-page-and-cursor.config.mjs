// A blog with page-number pagination and a services list with cursor pagination.
import { apiSource, createSitemap, routesSource } from '@huzaifa10x/dynamic-sitemap-service'
import routes from './sitemap.routes.mjs'

export const sitemap = createSitemap({
  baseUrl: 'https://example.com',
  sources: [
    routesSource(routes),

    // GET /posts?page=1&per_page=100 → { data: [...], meta: { last_page: 7 } }
    apiSource({
      name: 'posts',
      url: 'https://cms.example.com/api/posts',
      pagination: { type: 'page', sizeParam: 'per_page', size: 100, totalPages: 'meta.last_page' },
      headers: { authorization: `Bearer ${process.env.CMS_TOKEN}` },
      map: (post) => post.status === 'published' && { path: `/blog/${post.slug}`, updatedAt: post.updated_at, images: [post.cover] },
      changefreq: 'monthly',
    }),

    // GET /services?cursor=abc → { items: [...], next_cursor: "def" | null }
    // No updated_at in this API: each record is fingerprinted instead, so lastmod moves when it changes.
    apiSource({
      name: 'services',
      url: 'https://cms.example.com/api/services',
      pagination: { type: 'cursor', cursor: 'next_cursor' },
      items: 'items',
      map: (service) => `/services/${service.slug}`,
    }),
  ],
  verify: true,
})
export default sitemap
