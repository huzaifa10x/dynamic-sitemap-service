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
export interface XmlRoutesOptions {
    /**
     * Path of the CSS stylesheet that makes the sitemap readable in a browser. Default `/sitemap.css`
     * (serve it with the `stylesheet` handler). `false` leaves the XML unstyled.
     */
    stylesheet?: string | false;
    /**
     * `false` leaves hreflang (`xhtml:link`) alternates out of the XML. Together with
     * `stylesheet: false` this makes browsers show their built-in collapsible XML tree — they only do
     * that for a file with no stylesheet and no XHTML-namespace elements. Keep hreflang in the pages'
     * own `<link rel="alternate">` tags when you turn it off here.
     */
    hreflang?: boolean;
}
/**
 * Route handlers that serve the sitemap as hand-built XML — a browser-readable table (like
 * WordPress SEO plugins), and a real sitemap index once the site passes `chunkSize` URLs.
 *
 *   // app/sitemap.xml/route.js      → export const { GET } = createXmlRoutes(sitemap).index
 *   // app/sitemap.css/route.js      → export const { GET } = createXmlRoutes(sitemap).stylesheet
 *   // app/sitemaps/[id]/route.js    → export const { GET } = createXmlRoutes(sitemap).chunk   (large sites only)
 *
 * Use these INSTEAD of `app/sitemap.js`, not together with it.
 */
export declare function createXmlRoutes(sitemap: Sitemap, options?: XmlRoutesOptions): {
    index: {
        GET: () => Promise<Response>;
    };
    stylesheet: {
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
