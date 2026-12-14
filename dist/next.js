import { createHash, timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
const XML_HEADERS = { 'content-type': 'application/xml; charset=utf-8' };
const sameSecret = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
/**
 * Route handler that syncs immediately and purges the cached sitemap — call it from a backend webhook
 * ("car saved"), a cron job, or by hand:
 *
 *   // app/api/sitemap/refresh/route.js
 *   export const { GET, POST } = createRefreshRoute(sitemap)
 *
 *   curl -X POST https://site.com/api/sitemap/refresh -H "Authorization: Bearer $SITEMAP_REFRESH_SECRET"
 */
export function createRefreshRoute(sitemap, options = {}) {
    const handle = async (request) => {
        const secret = options.secret ?? process.env.SITEMAP_REFRESH_SECRET;
        if (!secret)
            return Response.json({ ok: false, error: 'SITEMAP_REFRESH_SECRET is not configured' }, { status: 503 });
        const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? new URL(request.url).searchParams.get('secret') ?? '';
        if (!sameSecret(given, secret))
            return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
        try {
            const report = await sitemap.sync();
            // With `trailingSlash: true` Next tags the route as "/sitemap.xml/", so purge both spellings.
            for (const path of options.revalidate ?? ['/sitemap.xml']) {
                revalidatePath(path);
                revalidatePath(path.endsWith('/') ? path.slice(0, -1) : `${path}/`);
            }
            return Response.json({
                ok: true,
                total: report.total,
                added: report.added,
                removed: report.removed,
                modified: report.modified,
                excluded: report.excluded,
                failedSources: report.failedSources,
                heldSources: report.heldSources,
                durationMs: report.durationMs,
                store: report.store,
            });
        }
        catch (error) {
            return Response.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
        }
    };
    return { GET: handle, POST: handle };
}
/**
 * Route handlers for sites that outgrow one file (> `chunkSize` URLs) and need a real sitemap index
 * at `/sitemap.xml` — something `app/sitemap.js` + `generateSitemaps` does not produce.
 *
 *   // app/sitemap.xml/route.js      → export const { GET } = createXmlRoutes(sitemap).index
 *   // app/sitemaps/[id]/route.js    → export const { GET } = createXmlRoutes(sitemap).chunk
 *
 * (Use these INSTEAD of `app/sitemap.js`, not together with it.)
 */
export function createXmlRoutes(sitemap) {
    return {
        index: {
            GET: async () => new Response(await sitemap.xml(), { headers: XML_HEADERS }),
        },
        chunk: {
            GET: async (_request, context) => {
                const { id } = await context.params;
                const xml = await sitemap.chunkXml(Number(String(id).replace(/\.xml$/, '')));
                return xml ? new Response(xml, { headers: XML_HEADERS }) : new Response('Not found', { status: 404 });
            },
        },
    };
}
