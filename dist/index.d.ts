import type { SitemapConfig, SitemapUrl, SyncReport } from './types.js';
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
    handler(props?: {
        id?: unknown;
    }): Promise<SitemapUrl[]>;
    /** For `export const generateSitemaps` — one id per chunk of `chunkSize` URLs. */
    generateSitemaps(): Promise<Array<{
        id: number;
    }>>;
    /** Number of chunk files needed for the current URL count. */
    chunkCount(): Promise<number>;
    /** XML for `/sitemap.xml`: a urlset, or a sitemap index when there is more than one chunk. */
    xml(options?: {
        chunkUrl?: (id: number) => string;
        stylesheet?: string;
        hreflang?: boolean;
    }): Promise<string>;
    /** XML urlset for one chunk. Null when the id is out of range. */
    chunkXml(id: number, options?: {
        stylesheet?: string;
        hreflang?: boolean;
    }): Promise<string | null>;
    /** Report of the latest sync, if any. */
    report(): Promise<SyncReport | undefined>;
}
/** Create the sitemap service for one site. Create it once (module scope) and reuse it. */
export declare function createSitemap(config: SitemapConfig): Sitemap;
export { runSync, snapshotToUrls } from './engine.js';
export { hashPage, inspectPage, parsePage, type PageFacts, type PageVerdict } from './inspect.js';
export { fetchAllPages, PaginationError, type PaginateOptions, type Pagination } from './paginate.js';
export { apiSource, crawlSource, routesSource, staticSource, type ApiSourceOptions, type CrawlSourceOptions, type RoutesManifest } from './sources.js';
export { autoStore, fileStore, httpStore, isServerless, memoryStore, upstashStore } from './stores.js';
export type * from './types.js';
export { hashOf, rawFetch } from './utils.js';
export { buildIndexXml, buildUrlsetXml, SITEMAP_CSS } from './xml.js';
