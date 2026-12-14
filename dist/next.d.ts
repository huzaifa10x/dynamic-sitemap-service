import type { Sitemap } from './index.js';
export interface RefreshOptions {
    /** Shared secret. Default: `process.env.SITEMAP_REFRESH_SECRET`. Without one the endpoint refuses every call. */
    secret?: string;
    /** Paths whose cached output is dropped after the sync. Default `['/sitemap.xml']`. */
    revalidate?: string[];
}
/**
 * Route handler that syncs immediately and purges the cached sitemap — call it from a backend webhook
 * ("car saved"), a cron job, or by hand:
 *
 *   // app/api/sitemap/refresh/route.js
 *   export const { GET, POST } = createRefreshRoute(sitemap)
 *
 *   curl -X POST https://site.com/api/sitemap/refresh -H "Authorization: Bearer $SITEMAP_REFRESH_SECRET"
 */
export declare function createRefreshRoute(sitemap: Sitemap, options?: RefreshOptions): {
    GET: (request: Request) => Promise<Response>;
    POST: (request: Request) => Promise<Response>;
};
/**
 * Route handlers for sites that outgrow one file (> `chunkSize` URLs) and need a real sitemap index
 * at `/sitemap.xml` — something `app/sitemap.js` + `generateSitemaps` does not produce.
 *
 *   // app/sitemap.xml/route.js      → export const { GET } = createXmlRoutes(sitemap).index
 *   // app/sitemaps/[id]/route.js    → export const { GET } = createXmlRoutes(sitemap).chunk
 *
 * (Use these INSTEAD of `app/sitemap.js`, not together with it.)
 */
export declare function createXmlRoutes(sitemap: Sitemap): {
    index: {
        GET: () => Promise<Response>;
    };
    chunk: {
        GET: (_request: Request, context: {
            params: Promise<{
                id: string;
            }> | {
                id: string;
            };
        }) => Promise<Response>;
    };
};
