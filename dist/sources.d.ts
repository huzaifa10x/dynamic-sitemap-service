import { type PaginateOptions, type Pagination } from './paginate.js';
import type { ChangeFreq, EntryInput, Pattern, SitemapSource, VerifyOptions } from './types.js';
type Common = {
    name?: string;
    priority?: number;
    changefreq?: ChangeFreq;
    verify?: boolean;
};
/** A hand-written list of pages. */
export declare function staticSource(pages: Array<string | EntryInput>, options?: Common): SitemapSource;
/** Shape of the file written by `dynamic-sitemap scan` (see scan.ts). */
export interface RoutesManifest {
    generatedAt?: string;
    routes: Array<{
        path: string;
        hash?: string;
        lastmod?: string;
    }>;
}
/**
 * The static routes of the `app/` directory, from the manifest produced by `dynamic-sitemap scan`.
 * Import the JSON and pass it in — bundling it is what makes it available on serverless hosts,
 * where the source tree does not exist at runtime.
 */
export declare function routesSource(manifest: RoutesManifest, options?: Common): SitemapSource;
export interface ApiSourceOptions<T = any> extends Common, Omit<PaginateOptions<T>, 'url' | 'pagination'> {
    name: string;
    /** Endpoint of the first batch. A function is evaluated at sync time (handy for env-based hosts). */
    url: string | (() => string);
    /** Default `{ type: 'none' }` — a single request. */
    pagination?: Pagination;
    /**
     * Record → sitemap entries. Return a path, an entry, several of them (e.g. one per language),
     * or null/undefined to leave the record out (drafts, inactive items).
     */
    map: (item: T) => string | EntryInput | Array<string | EntryInput> | null | undefined | false;
    /**
     * Fingerprint each record so that edits move lastmod even when the API has no `updated_at`.
     * `auto` (default): hash the whole record only for entries that have no `updatedAt`.
     * `true`: always hash the whole record. A function selects the fields worth hashing.
     */
    fingerprint?: 'auto' | boolean | ((item: T) => unknown);
}
/**
 * Records from a backend API, walked through every page / "Load More" batch until exhausted.
 * Throws on any incomplete walk, which makes the engine keep this source's previous URLs.
 */
export declare function apiSource<T = any>(options: ApiSourceOptions<T>): SitemapSource;
export interface CrawlSourceOptions extends Common {
    /** Where to start. Default `['/']`. */
    seeds?: string[];
    /** Fetch pages from here instead of the config's verify origin / baseUrl. */
    origin?: string;
    /** Only follow/collect matching paths. */
    include?: Pattern[];
    exclude?: Pattern[];
    /** Default 2000. */
    maxPages?: number;
    /** Link distance from a seed. Default 6. */
    maxDepth?: number;
    /** Default 6. */
    concurrency?: number;
    /** Stop discovering after this long; whatever was not reached keeps its previous state. Default 60 000 ms. */
    budgetMs?: number;
    /** Request options shared with verification (timeout, user agent, canonical mode, hash). */
    page?: Pick<VerifyOptions, 'timeoutMs' | 'userAgent' | 'headers' | 'canonical' | 'hash'>;
}
/**
 * Breadth-first crawl of the site's own internal links, like a search-engine spider.
 * Finds whatever is reachable by <a href>; pages only reachable through client-side "Load More"
 * buttons are not links, so pair this with an `apiSource` for those.
 *
 * It needs the site to be up: use it on a running server (PM2 / Hostinger / cron), not during `next build`.
 */
export declare function crawlSource(options?: CrawlSourceOptions): SitemapSource;
export {};
