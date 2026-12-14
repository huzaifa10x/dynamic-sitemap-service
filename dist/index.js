import { runSync, snapshotToUrls } from './engine.js';
import { autoStore } from './stores.js';
import { consoleLogger, errorMessage, silentLogger } from './utils.js';
import { buildIndexXml, buildUrlsetXml } from './xml.js';
/** Create the sitemap service for one site. Create it once (module scope) and reuse it. */
export function createSitemap(config) {
    if (!/^https?:\/\//.test(config.baseUrl ?? ''))
        throw new Error('createSitemap: "baseUrl" must be an absolute http(s) URL');
    const log = config.logger === false ? silentLogger : (config.logger ?? consoleLogger);
    // One key per site, so several projects can share a single KV database.
    const store = config.store ?? autoStore({ key: `sitemap:${new URL(config.baseUrl).host}` });
    const chunkSize = Math.min(config.chunkSize ?? 45_000, 50_000);
    const minInterval = config.minSyncIntervalMs ?? 60_000;
    const baseUrl = config.baseUrl.replace(/\/+$/, '');
    let cached = null;
    let inflight = null;
    let warned = false;
    const loadStored = async () => {
        try {
            return (await store.load()) ?? cached;
        }
        catch (error) {
            log.warn(`could not load snapshot from ${store.kind}: ${errorMessage(error)}`);
            return cached;
        }
    };
    const doSync = () => (inflight ??= (async () => {
        try {
            if (!store.durable && !warned) {
                warned = true;
                log.warn(`snapshot store "${store.kind}" is not durable on this host — lastmod for pages without their own timestamp will be omitted until a durable store is configured`);
            }
            const previous = await loadStored();
            const next = await runSync({ config, previous, log, store: { kind: store.kind, durable: store.durable } });
            cached = next;
            try {
                await store.save(next);
            }
            catch (error) {
                log.warn(`could not save snapshot to ${store.kind}: ${errorMessage(error)}`);
            }
            if (config.onSync && next.report)
                await Promise.resolve(config.onSync(next.report)).catch((e) => log.warn(`onSync hook failed: ${errorMessage(e)}`));
            return next;
        }
        finally {
            inflight = null;
        }
    })());
    const age = (s) => (s ? Date.now() - Date.parse(s.syncedAt) : Infinity);
    const current = async () => {
        if (age(cached) < minInterval)
            return cached;
        const stored = await loadStored();
        if (age(stored) < minInterval)
            return (cached = stored);
        try {
            return await doSync();
        }
        catch (error) {
            // A failed sync must not take the sitemap down: keep serving the last good one.
            if (!stored)
                throw error;
            log.error(`sync failed, serving the snapshot from ${stored.syncedAt}: ${errorMessage(error)}`);
            return stored;
        }
    };
    const urls = async () => snapshotToUrls(await current(), config);
    const chunk = (all, id) => all.slice(id * chunkSize, (id + 1) * chunkSize);
    const chunkCount = async () => Math.max(1, Math.ceil((await urls()).length / chunkSize));
    return {
        config,
        sync: async () => (await doSync()).report,
        urls,
        chunkCount,
        async handler(props) {
            const all = await urls();
            // Next 15 passes `{ id: number }`, Next 16 `{ id: Promise<string> }`; plain calls pass nothing.
            const raw = props && 'id' in props ? await props.id : undefined;
            return raw === undefined || raw === null ? all : chunk(all, Number(raw));
        },
        generateSitemaps: async () => Array.from({ length: await chunkCount() }, (_, id) => ({ id })),
        async xml(options = {}) {
            const all = await urls();
            if (all.length <= chunkSize)
                return buildUrlsetXml(all, options.stylesheet, options.hreflang);
            const chunkUrl = options.chunkUrl ?? ((id) => `${baseUrl}/sitemaps/${id}.xml`);
            return buildIndexXml(Array.from({ length: Math.ceil(all.length / chunkSize) }, (_, id) => ({
                url: chunkUrl(id),
                lastModified: chunk(all, id).reduce((max, u) => (u.lastModified && (!max || u.lastModified > max) ? u.lastModified : max), undefined),
            })), options.stylesheet);
        },
        async chunkXml(id, options = {}) {
            const part = Number.isInteger(id) && id >= 0 ? chunk(await urls(), id) : [];
            return part.length ? buildUrlsetXml(part, options.stylesheet, options.hreflang) : null;
        },
        report: async () => (await loadStored())?.report,
    };
}
export { runSync, snapshotToUrls } from './engine.js';
export { hashPage, inspectPage, parsePage } from './inspect.js';
export { fetchAllPages, PaginationError } from './paginate.js';
export { apiSource, crawlSource, routesSource, staticSource } from './sources.js';
export { autoStore, fileStore, httpStore, isServerless, memoryStore, upstashStore } from './stores.js';
export { hashOf, rawFetch } from './utils.js';
export { buildIndexXml, buildUrlsetXml, SITEMAP_CSS } from './xml.js';
