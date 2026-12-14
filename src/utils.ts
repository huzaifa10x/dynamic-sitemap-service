import { createHash } from 'node:crypto';
import type { DateLike, Logger, Pattern } from './types.js';

export const sha1 = (input: string): string => createHash('sha1').update(input).digest('hex');

/** JSON with sorted keys, so the same record always hashes the same regardless of key order. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

export const hashOf = (value: unknown): string => sha1(typeof value === 'string' ? value : stableStringify(value));

/** Read `a.b.0.c` from an object. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

export type Selector<T> = string | ((response: any) => T);

export function select<T>(response: unknown, selector: Selector<T> | undefined): T | undefined {
  if (selector === undefined) return undefined;
  return typeof selector === 'function' ? selector(response) : (getPath(response, selector) as T | undefined);
}

export function toDate(value: DateLike): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number') date = new Date(value < 1e11 ? value * 1000 : value); // unix seconds or ms
  else date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else re += '[^/]*';
    } else re += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  // "/blog/**" should also match "/blog" and "/blog/"; a trailing slash on the pattern is optional.
  re = re.replace(/\/\.\*$/, '(?:/.*)?').replace(/\/$/, '');
  return new RegExp(`^${re}/?$`);
}

const globCache = new Map<string, RegExp>();

export function matches(path: string, pattern: Pattern): boolean {
  if (typeof pattern === 'function') return pattern(path);
  if (pattern instanceof RegExp) return pattern.test(path);
  let re = globCache.get(pattern);
  if (!re) globCache.set(pattern, (re = globToRegExp(pattern)));
  return re.test(path);
}

export const matchesAny = (path: string, patterns: Pattern[] | undefined): boolean =>
  !!patterns && patterns.some((p) => matches(path, p));

/**
 * Turn a path or same-site URL into the canonical pathname used as the snapshot key.
 * Returns null for other origins, non-http links, and anything with a query string (not sitemap material).
 */
export function normalizePath(input: string, baseUrl: string, trailingSlash: boolean): string | null {
  let url: URL;
  try {
    url = new URL(input, baseUrl + '/');
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (/^https?:\/\//i.test(input) && url.host.replace(/^www\./, '') !== new URL(baseUrl).host.replace(/^www\./, '')) return null;
  if (url.search) return null;
  let path = url.pathname.replace(/\/{2,}/g, '/');
  const isFile = /\.[a-z0-9]{1,8}$/i.test(path);
  if (path !== '/' && !isFile) path = trailingSlash ? path.replace(/\/?$/, '/') : path.replace(/\/$/, '');
  return path;
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Run `fn` over `items` with bounded parallelism. `fn` returning false stops handing out new work. */
export async function pool<T>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<boolean | void>): Promise<void> {
  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const index = next++;
      if ((await fn(items[index]!, index)) === false) stopped = true;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
}

/**
 * The platform fetch, bypassing Next.js' patched version. Inside an ISR route the patched fetch either
 * caches responses in the Data Cache or (with `cache: 'no-store'`) turns the route dynamic; a sync must
 * always read the live dataset and must not change how the route is rendered. Outside Next this is plain fetch.
 */
export const rawFetch: typeof fetch = (input, init) => {
  const current = globalThis.fetch as typeof fetch & { _nextOriginalFetch?: typeof fetch };
  return (current._nextOriginalFetch ?? current)(input, init);
};

/** Next.js control-flow errors ("dynamic server usage", redirects…) must reach the framework untouched. */
export function rethrowFrameworkError(error: unknown): void {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest === 'string' && /^(DYNAMIC_SERVER_USAGE|NEXT_|BAILOUT_TO_CLIENT)/.test(digest)) throw error;
}

export interface RetryOptions {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  fetch?: typeof fetch;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** fetch with a per-attempt timeout and exponential backoff on network errors and 408/425/429/5xx. */
export async function fetchRetry(url: string, init: RequestInit = {}, opts: RetryOptions = {}): Promise<Response> {
  const { timeoutMs = 15_000, retries = 2, retryDelayMs = 500 } = opts;
  const doFetch = opts.fetch ?? rawFetch;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs * 2 ** (attempt - 1));
    try {
      const res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (!RETRYABLE.has(res.status) || attempt === retries) return res;
      lastError = new Error(`HTTP ${res.status}`);
      await res.body?.cancel().catch(() => {});
    } catch (error) {
      rethrowFrameworkError(error);
      lastError = error;
    }
  }
  throw new Error(`Request failed after ${retries + 1} attempts: ${url} (${errorMessage(lastError)})`);
}

export const errorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: { code?: string; message?: string } }).cause;
  return cause?.code || cause?.message ? `${error.message}: ${cause.code ?? cause.message}` : error.message;
};

export const consoleLogger: Logger = {
  info: (msg) => console.log(`[sitemap] ${msg}`),
  warn: (msg) => console.warn(`[sitemap] ${msg}`),
  error: (msg) => console.error(`[sitemap] ${msg}`),
};

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
