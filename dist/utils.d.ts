import type { DateLike, Logger, Pattern } from './types.js';
export declare const sha1: (input: string) => string;
/** JSON with sorted keys, so the same record always hashes the same regardless of key order. */
export declare function stableStringify(value: unknown): string;
export declare const hashOf: (value: unknown) => string;
/** Read `a.b.0.c` from an object. */
export declare function getPath(obj: unknown, path: string): unknown;
export type Selector<T> = string | ((response: any) => T);
export declare function select<T>(response: unknown, selector: Selector<T> | undefined): T | undefined;
export declare function toDate(value: DateLike): Date | undefined;
export declare function matches(path: string, pattern: Pattern): boolean;
export declare const matchesAny: (path: string, patterns: Pattern[] | undefined) => boolean;
/**
 * Turn a path or same-site URL into the canonical pathname used as the snapshot key.
 * Returns null for other origins, non-http links, and anything with a query string (not sitemap material).
 */
export declare function normalizePath(input: string, baseUrl: string, trailingSlash: boolean): string | null;
export declare const sleep: (ms: number) => Promise<void>;
/** Run `fn` over `items` with bounded parallelism. `fn` returning false stops handing out new work. */
export declare function pool<T>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<boolean | void>): Promise<void>;
/**
 * The platform fetch, bypassing Next.js' patched version. Inside an ISR route the patched fetch either
 * caches responses in the Data Cache or (with `cache: 'no-store'`) turns the route dynamic; a sync must
 * always read the live dataset and must not change how the route is rendered. Outside Next this is plain fetch.
 */
export declare const rawFetch: typeof fetch;
/** Next.js control-flow errors ("dynamic server usage", redirects…) must reach the framework untouched. */
export declare function rethrowFrameworkError(error: unknown): void;
export interface RetryOptions {
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
    fetch?: typeof fetch;
}
/** fetch with a per-attempt timeout and exponential backoff on network errors and 408/425/429/5xx. */
export declare function fetchRetry(url: string, init?: RequestInit, opts?: RetryOptions): Promise<Response>;
export declare const errorMessage: (error: unknown) => string;
export declare const consoleLogger: Logger;
export declare const silentLogger: Logger;
