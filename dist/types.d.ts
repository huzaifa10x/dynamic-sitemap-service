export type ChangeFreq = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
/** A glob (`/blog/**`, `*` = one segment, `**` = any depth), a RegExp, or a predicate on the pathname. */
export type Pattern = string | RegExp | ((path: string) => boolean);
export type DateLike = string | number | Date | null | undefined;
/** What a source reports for one URL. Only `path` is required. */
export interface EntryInput {
    /** Site-relative path (`/cars/x/`) or an absolute URL on the same site. */
    path: string;
    /** The record's own modification time (`updated_at`, CMS timestamp…). The most trusted lastmod signal. */
    updatedAt?: DateLike;
    /** Content fingerprint. When it changes between two syncs, lastmod moves to the time of that sync. */
    hash?: string;
    priority?: number;
    changefreq?: ChangeFreq;
    /** hreflang → path or URL, e.g. `{ en: '/x/', ar: '/ar/x/' }`. */
    alternates?: Record<string, string>;
    images?: string[];
    /** Override the HTTP verification setting for this one URL. */
    verify?: boolean;
}
export interface Logger {
    debug?(msg: string): void;
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
}
export interface SourceContext {
    /** Public site URL, no trailing slash. */
    baseUrl: string;
    /** Where pages are fetched from when crawling (may be an internal address). */
    origin: string;
    trailingSlash: boolean;
    fetch: typeof fetch;
    log: Logger;
    /** What this source contributed on the previous successful sync. */
    previous: readonly SnapshotEntry[];
}
export interface SitemapSource {
    /** Unique, stable name. Stored in the snapshot, so renaming it looks like "everything removed + added". */
    name: string;
    load(ctx: SourceContext): Promise<EntryInput[]> | EntryInput[];
    /** Applied to entries that do not set their own. */
    priority?: number;
    changefreq?: ChangeFreq;
    /** Override HTTP verification for every URL of this source. */
    verify?: boolean;
}
export type ExcludeReason = 'gone' | 'redirect' | 'noindex' | 'canonical' | 'not-html';
export interface SnapshotEntry {
    /** Normalised pathname — the key of the entry. */
    path: string;
    source: string;
    /** `listed` = in the sitemap. `excluded` = still reported by its source but failed verification. */
    status: 'listed' | 'excluded';
    reason?: ExcludeReason;
    lastmod?: string;
    firstSeen: string;
    /** Fingerprint from the source (record hash / file hash). */
    hash?: string;
    /** Fingerprint of the rendered page, set by HTTP verification. */
    pageHash?: string;
    /** When either fingerprint last changed. */
    changedAt?: string;
    /** When the URL was last verified over HTTP. */
    checkedAt?: string;
    priority?: number;
    changefreq?: ChangeFreq;
    alternates?: Record<string, string>;
    images?: string[];
}
export interface Snapshot {
    version: 1;
    syncedAt: string;
    entries: Record<string, SnapshotEntry>;
    /** Per source: consecutive syncs in which a suspiciously large removal was held back. */
    heldRemovals?: Record<string, number>;
    report?: SyncReport;
}
export interface SnapshotStore {
    readonly kind: string;
    /** False when state does not survive restarts/deploys (memory, serverless /tmp). */
    readonly durable: boolean;
    load(): Promise<Snapshot | null>;
    save(snapshot: Snapshot): Promise<void>;
}
export interface VerifyOptions {
    /** Default true when `verify` is an object. */
    enabled?: boolean;
    /**
     * Where to fetch pages from. Defaults to `baseUrl`. On a VPS point it at the local server
     * (`http://127.0.0.1:3000`) to skip the CDN and DNS.
     */
    origin?: string;
    /** Parallel requests. Default 6. */
    concurrency?: number;
    /** Per-request timeout. Default 10 000 ms. */
    timeoutMs?: number;
    /**
     * Wall-clock budget per sync. URLs that do not fit are verified on later syncs (never-checked and
     * longest-unchecked first) and keep their previous verdict meanwhile. Default 20 000 ms.
     */
    budgetMs?: number;
    /** Do not re-verify a URL more often than this. Default 0 (every sync, budget permitting). */
    recheckAfterMs?: number;
    /**
     * `loose` (default): drop a page whose canonical points to a different path, ignoring a trailing-slash
     * difference. `strict`: any difference drops it. `ignore`: never look at canonical.
     */
    canonical?: 'loose' | 'strict' | 'ignore';
    /**
     * Fingerprint the rendered page so content edits move lastmod. Default true: hashes the visible text of
     * `<main>` (or `<body>`) plus title and meta description. Pass a function to pick your own stable content.
     */
    hash?: boolean | ((html: string, path: string) => string);
    userAgent?: string;
    headers?: Record<string, string>;
}
export interface RemovalGuardOptions {
    /** Hold the removal when more than this share of a source's URLs vanish in one sync. Default 0.5. */
    maxRatio?: number;
    /** Only guard sources that had at least this many URLs. Default 10. */
    minPrevious?: number;
    /** Accept the removal once it has been seen this many syncs in a row. Default 2. */
    confirmRuns?: number;
}
export interface SitemapConfig {
    /** Public origin, e.g. `https://example.com`. */
    baseUrl: string;
    sources: SitemapSource[];
    /** Must match `trailingSlash` in next.config. Default false. */
    trailingSlash?: boolean;
    /** If given, only matching paths are kept. */
    include?: Pattern[];
    /** Matching paths are dropped. */
    exclude?: Pattern[];
    /** Per-path overrides; first match wins. Precedence: entry → rule → source → `defaults`. */
    rules?: Array<{
        match: Pattern;
        priority?: number;
        changefreq?: ChangeFreq;
    }>;
    defaults?: {
        priority?: number;
        changefreq?: ChangeFreq;
    };
    /**
     * Locale prefixes, e.g. `{ en: '/', ar: '/ar/' }`. URLs that exist under several prefixes are linked
     * with hreflang alternates automatically (unless the entry already carries its own).
     */
    locales?: Record<string, string>;
    /** Locale used for `x-default`. */
    defaultLocale?: string;
    /** Last word on every entry: edit it, or return null to drop it. */
    transform?: (entry: EntryInput & {
        source: string;
    }) => (EntryInput & {
        source?: string;
    }) | null | undefined;
    /** Snapshot persistence. Default: `autoStore()`. */
    store?: SnapshotStore;
    /** HTTP verification (status / redirect / noindex / canonical / page hash). Default off. */
    verify?: boolean | VerifyOptions;
    /**
     * A source threw (API down, timeout…):
     * `keep-previous` (default) reuses its URLs from the last snapshot, and throws when there is none so the
     * host keeps serving the last good sitemap. `skip` drops the source for this run. `throw` always fails.
     */
    onSourceError?: 'keep-previous' | 'skip' | 'throw';
    removalGuard?: false | RemovalGuardOptions;
    /** lastmod for a URL seen for the first time with no timestamp of its own. Default `now`. */
    firstSeen?: 'now' | 'omit';
    /** `datetime` (default) → `2026-01-31T10:00:00.000Z`, `date` → `2026-01-31`. */
    lastmodFormat?: 'datetime' | 'date';
    /** Serve from the stored snapshot instead of re-syncing when it is younger than this. Default 60 000 ms. */
    minSyncIntervalMs?: number;
    /** URLs per sitemap file before a sitemap index is used. Default 45 000 (protocol max 50 000). */
    chunkSize?: number;
    fetch?: typeof fetch;
    logger?: Logger | false;
    /** Called after every sync that actually ran. */
    onSync?: (report: SyncReport) => void | Promise<void>;
}
export interface SitemapUrl {
    url: string;
    lastModified?: string;
    changeFrequency?: ChangeFreq;
    priority?: number;
    alternates?: {
        languages: Record<string, string>;
    };
    images?: string[];
}
export interface SyncReport {
    syncedAt: string;
    durationMs: number;
    total: number;
    added: string[];
    removed: string[];
    modified: string[];
    /** Reported by a source but kept out of the sitemap by verification. */
    excluded: Array<{
        path: string;
        reason: ExcludeReason;
    }>;
    verified: number;
    /** Sources that failed and were served from the previous snapshot (or skipped). */
    failedSources: Array<{
        name: string;
        error: string;
        action: 'kept-previous' | 'skipped';
    }>;
    /** Sources whose large removal is being held until confirmed. */
    heldSources: string[];
    store: {
        kind: string;
        durable: boolean;
    };
}
