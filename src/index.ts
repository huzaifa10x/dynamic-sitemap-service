import { runSync, snapshotToUrls } from './engine.js';
import { autoStore } from './stores.js';
import type { SitemapConfig, SitemapUrl, Snapshot, SyncReport } from './types.js';
import { consoleLogger, errorMessage, silentLogger } from './utils.js';
import { buildIndexXml, buildUrlsetXml } from './xml.js';

export interface Sitemap {
  readonly config: SitemapConfig;
  /** Run a full sync now (concurrent calls share one run) and persist the new snapshot. */
  sync(): Promise<SyncReport>;
  /** Current URL list. Re-syncs first when the stored snapshot is older than `minSyncIntervalMs`. */
  urls(): Promise<SitemapUrl[]>;
  /**
   * Default export for `app/sitemap.(js|ts)`. Called with no argument it returns every URL; with the
   * `{ id }` Next passes when `generateSitemaps` is exported it returns that chunk.
   */
  handler(props?: { id?: unknown }): Promise<SitemapUrl[]>;
  /** For `export const generateSitemaps` — one id per chunk of `chunkSize` URLs. */
  generateSitemaps(): Promise<Array<{ id: number }>>;
  /** Number of chunk files needed for the current URL count. */
  chunkCount(): Promise<number>;
  /** XML for `/sitemap.xml`: a urlset, or a sitemap index when there is more than one chunk. */
  xml(options?: { chunkUrl?: (id: number) => string; stylesheet?: string; hreflang?: boolean }): Promise<string>;
  /** XML urlset for one chunk. Null when the id is out of range. */
  chunkXml(id: number, options?: { stylesheet?: string; hreflang?: boolean }): Promise<string | null>;
  /** Report of the latest sync, if any. */
  report(): Promise<SyncReport | undefined>;
}

/** Create the sitemap service for one site. Create it once (module scope) and reuse it. */
export function createSitemap(config: SitemapConfig): Sitemap {
  if (!/^https?:\/\//.test(config.baseUrl ?? '')) throw new Error('createSitemap: "baseUrl" must be an absolute http(s) URL');
  const log = config.logger === false ? silentLogger : (config.logger ?? consoleLogger);
  // One key per site, so several projects can share a single KV database.
  const store = config.store ?? autoStore({ key: `sitemap:${new URL(config.baseUrl).host}` });
  const chunkSize = Math.min(config.chunkSize ?? 45_000, 50_000);
  const minInterval = config.minSyncIntervalMs ?? 60_000;
  const baseUrl = config.baseUrl.replace(/\/+$/, '');

  let cached: Snapshot | null = null;
  let inflight: Promise<Snapshot> | null = null;
  let warned = false;

  const loadStored = async (): Promise<Snapshot | null> => {
    try {
      return (await store.load()) ?? cached;
    } catch (error) {
      log.warn(`could not load snapshot from ${store.kind}: ${errorMessage(error)}`);
      return cached;
    }
  };

  const doSync = (): Promise<Snapshot> =>
    (inflight ??= (async () => {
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
        } catch (error) {
          log.warn(`could not save snapshot to ${store.kind}: ${errorMessage(error)}`);
        }
        if (config.onSync && next.report) await Promise.resolve(config.onSync(next.report)).catch((e) => log.warn(`onSync hook failed: ${errorMessage(e)}`));
        return next;
      } finally {
        inflight = null;
      }
    })());

  const age = (s: Snapshot | null) => (s ? Date.now() - Date.parse(s.syncedAt) : Infinity);

  const current = async (): Promise<Snapshot> => {
    if (age(cached) < minInterval) return cached!;
    const stored = await loadStored();
    if (age(stored) < minInterval) return (cached = stored!);
    try {
      return await doSync();
    } catch (error) {
      // A failed sync must not take the sitemap down: keep serving the last good one.
      if (!stored) throw error;
      log.error(`sync failed, serving the snapshot from ${stored.syncedAt}: ${errorMessage(error)}`);
      return stored;
    }
  };

  const urls = async () => snapshotToUrls(await current(), config);
  const chunk = (all: SitemapUrl[], id: number) => all.slice(id * chunkSize, (id + 1) * chunkSize);
  const chunkCount = async () => Math.max(1, Math.ceil((await urls()).length / chunkSize));

  return {
    config,
    sync: async () => (await doSync()).report!,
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
      if (all.length <= chunkSize) return buildUrlsetXml(all, options.stylesheet, options.hreflang);
      const chunkUrl = options.chunkUrl ?? ((id: number) => `${baseUrl}/sitemaps/${id}.xml`);
      return buildIndexXml(
        Array.from({ length: Math.ceil(all.length / chunkSize) }, (_, id) => ({
          url: chunkUrl(id),
          lastModified: chunk(all, id).reduce<string | undefined>((max, u) => (u.lastModified && (!max || u.lastModified > max) ? u.lastModified : max), undefined),
        })),
        options.stylesheet,
      );
    },
    async chunkXml(id, options = {}) {
      const part = Number.isInteger(id) && id >= 0 ? chunk(await urls(), id) : [];
      return part.length ? buildUrlsetXml(part, options.stylesheet, options.hreflang) : null;
    },
    report: async () => (await loadStored())?.report,
  };
}

export { runSync, snapshotToUrls } from './engine.js';
export { hashPage, inspectPage, parsePage, type PageFacts, type PageVerdict } from './inspect.js';
export { fetchAllPages, PaginationError, type PaginateOptions, type Pagination } from './paginate.js';
export { apiSource, crawlSource, routesSource, staticSource, type ApiSourceOptions, type CrawlSourceOptions, type RoutesManifest } from './sources.js';
export { autoStore, fileStore, httpStore, isServerless, memoryStore, upstashStore } from './stores.js';
export type * from './types.js';
export { hashOf, rawFetch } from './utils.js';
export { buildIndexXml, buildUrlsetXml, SITEMAP_CSS } from './xml.js';
