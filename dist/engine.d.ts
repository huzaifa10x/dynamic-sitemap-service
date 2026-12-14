import type { Logger, SitemapConfig, SitemapUrl, Snapshot } from './types.js';
export interface SyncContext {
    config: SitemapConfig;
    previous: Snapshot | null;
    log: Logger;
    store: {
        kind: string;
        durable: boolean;
    };
    now?: Date;
}
/**
 * One full sync: collect every source, filter, verify, diff against the previous snapshot and
 * compute lastmod. Pure with respect to storage — the caller loads `previous` and saves the result.
 */
export declare function runSync(ctx: SyncContext): Promise<Snapshot>;
/** Snapshot → the list of URLs to publish (absolute, sorted, listed only). */
export declare function snapshotToUrls(snapshot: Snapshot, config: Pick<SitemapConfig, 'baseUrl' | 'lastmodFormat'>): SitemapUrl[];
