import type { SnapshotStore } from './types.js';
/** Process memory only. For tests, or as a last resort. */
export declare function memoryStore(): SnapshotStore;
export interface FileStoreOptions {
    /** Directory for the snapshot. Default `<cwd>/.sitemap-state`. Keep it OUTSIDE folders your deploy replaces. */
    dir?: string;
    /** File name. Default `snapshot.json`. */
    file?: string;
    /** Set false when the directory is ephemeral (serverless /tmp). Default true. */
    durable?: boolean;
}
/**
 * JSON file on local disk — the right choice for PM2 / VPS / Hostinger Node.js.
 * Writes go to a temp file and are renamed into place, so a crash or a second PM2 worker
 * never leaves a half-written snapshot behind.
 */
export declare function fileStore(options?: FileStoreOptions): SnapshotStore;
export interface UpstashStoreOptions {
    /** REST URL. Default: `KV_REST_API_URL` or `UPSTASH_REDIS_REST_URL`. */
    url?: string;
    /** REST token. Default: `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_TOKEN`. */
    token?: string;
    /** Redis key. Use one per site/environment. Default `sitemap:snapshot`. */
    key?: string;
}
/**
 * Upstash Redis / Vercel KV over their REST API — plain fetch, no SDK. The durable option for
 * Vercel and other serverless hosts (free tier is plenty: one small key, one read + one write per sync).
 * The snapshot is gzipped, so ~50 000 URLs stay well under the 1 MB request limit.
 */
export declare function upstashStore(options?: UpstashStoreOptions): SnapshotStore;
export interface HttpStoreOptions {
    /** `GET` returns the stored JSON (404 = nothing yet), `PUT` replaces it. */
    url: string;
    headers?: Record<string, string>;
    /** HTTP method used to save. Default `PUT`. */
    method?: string;
}
/**
 * Keep the snapshot behind any URL that supports GET + PUT of a JSON document: one small endpoint on
 * your existing backend (Laravel, Express…), an S3/R2 presigned object, a blob store.
 */
export declare function httpStore(options: HttpStoreOptions): SnapshotStore;
export declare const isServerless: () => boolean;
/**
 * Pick a store from the environment, so the same config file works on every host:
 *  1. `SITEMAP_STATE_DIR` set            → file store in that directory
 *  2. Upstash / Vercel KV env vars set   → upstash store
 *  3. serverless host                    → file store in the OS temp dir (NOT durable — see README)
 *  4. anything else (PM2, Hostinger…)    → file store in `<cwd>/.sitemap-state`
 */
export declare function autoStore(options?: {
    key?: string;
}): SnapshotStore;
