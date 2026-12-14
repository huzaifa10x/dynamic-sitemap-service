import { inspectPage } from './inspect.js';
import { fetchAllPages, type PaginateOptions, type Pagination } from './paginate.js';
import type { ChangeFreq, EntryInput, Pattern, SitemapSource, VerifyOptions } from './types.js';
import { hashOf, matchesAny, normalizePath, pool } from './utils.js';

type Common = { name?: string; priority?: number; changefreq?: ChangeFreq; verify?: boolean };

/* ------------------------------ static ------------------------------ */

/** A hand-written list of pages. */
export function staticSource(pages: Array<string | EntryInput>, options: Common = {}): SitemapSource {
  return {
    ...options,
    name: options.name ?? 'static',
    load: () => pages.map((p) => (typeof p === 'string' ? { path: p } : p)),
  };
}

/* ------------------------------ routes ------------------------------ */

/** Shape of the file written by `dynamic-sitemap scan` (see scan.ts). */
export interface RoutesManifest {
  generatedAt?: string;
  routes: Array<{ path: string; hash?: string; lastmod?: string }>;
}

/**
 * The static routes of the `app/` directory, from the manifest produced by `dynamic-sitemap scan`.
 * Import the JSON and pass it in — bundling it is what makes it available on serverless hosts,
 * where the source tree does not exist at runtime.
 */
export function routesSource(manifest: RoutesManifest, options: Common = {}): SitemapSource {
  return {
    ...options,
    name: options.name ?? 'routes',
    load: () => (manifest?.routes ?? []).map((r) => ({ path: r.path, hash: r.hash, updatedAt: r.lastmod })),
  };
}

/* -------------------------------- api -------------------------------- */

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
export function apiSource<T = any>(options: ApiSourceOptions<T>): SitemapSource {
  const { name, url, pagination = { type: 'none' }, map, fingerprint = 'auto', priority, changefreq, verify, ...paginate } = options;
  return {
    name,
    priority,
    changefreq,
    verify,
    async load(ctx) {
      const items = await fetchAllPages<T>({ fetch: ctx.fetch, ...paginate, url: typeof url === 'function' ? url() : url, pagination });
      const entries: EntryInput[] = [];
      for (const item of items) {
        const mapped = map(item);
        if (!mapped) continue;
        for (const one of Array.isArray(mapped) ? mapped : [mapped]) {
          const entry: EntryInput = typeof one === 'string' ? { path: one } : { ...one };
          if (!entry.path) continue;
          if (entry.hash === undefined) {
            if (typeof fingerprint === 'function') entry.hash = hashOf(fingerprint(item));
            else if (fingerprint === true || (fingerprint === 'auto' && !entry.updatedAt)) entry.hash = hashOf(item);
          }
          entries.push(entry);
        }
      }
      ctx.log.debug?.(`${name}: ${items.length} records → ${entries.length} URLs`);
      return entries;
    },
  };
}

/* ------------------------------- crawl ------------------------------- */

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
export function crawlSource(options: CrawlSourceOptions = {}): SitemapSource {
  const { seeds = ['/'], maxPages = 2000, maxDepth = 6, concurrency = 6, budgetMs = 60_000 } = options;
  return {
    name: options.name ?? 'crawl',
    priority: options.priority,
    changefreq: options.changefreq,
    // Every crawled page has just been inspected; the engine does not need to fetch it again.
    verify: options.verify ?? false,
    async load(ctx) {
      const origin = (options.origin ?? ctx.origin).replace(/\/$/, '');
      const hosts = [new URL(origin).host, new URL(ctx.baseUrl).host];
      const norm = (href: string, from: string) => {
        // Resolve relative to the page, then drop the origin: internal and public hosts are both "us".
        let u: URL;
        try {
          u = new URL(href, origin + from);
        } catch {
          return null;
        }
        if (!hosts.includes(u.host) || u.search) return null;
        return normalizePath(u.pathname, ctx.baseUrl, ctx.trailingSlash);
      };
      const allowed = (p: string) => (!options.include || matchesAny(p, options.include)) && !matchesAny(p, options.exclude);

      const started = Date.now();
      const depthOf = new Map<string, number>();
      const found = new Map<string, EntryInput>();
      const settled = new Set<string>(); // pages that gave a definite answer
      let frontier = seeds.map((s) => norm(s, '/')).filter((p): p is string => !!p);
      frontier.forEach((p) => depthOf.set(p, 0));
      let networkFailures = 0;
      let complete = true;

      while (frontier.length) {
        const nextFrontier: string[] = [];
        await pool(frontier, concurrency, async (path) => {
          if (Date.now() - started > budgetMs) return (complete = false);
          const verdict = await inspectPage(path, origin, options.page, ctx.fetch);
          if (verdict.kind === 'unknown') {
            complete = false;
            if (verdict.network && ++networkFailures >= 5 && found.size === 0) throw new Error(`Site unreachable at ${origin} (${verdict.detail})`);
            return;
          }
          settled.add(path);
          if (verdict.kind !== 'ok') return;
          found.set(path, {
            path,
            hash: verdict.pageHash,
            updatedAt: verdict.lastModified,
            alternates: Object.keys(verdict.alternates).length ? verdict.alternates : undefined,
          });
          const depth = depthOf.get(path)!;
          if (depth >= maxDepth) return;
          for (const href of verdict.links) {
            const target = norm(href, path);
            if (!target || depthOf.has(target) || !allowed(target) || /\.[a-z0-9]{1,8}$/i.test(target)) continue;
            if (depthOf.size >= maxPages) {
              complete = false;
              break;
            }
            depthOf.set(target, depth + 1);
            nextFrontier.push(target);
          }
        });
        frontier = nextFrontier;
      }

      // A cut-short crawl must not look like "those pages were deleted": carry over what was not reached.
      if (!complete) {
        let carried = 0;
        for (const prev of ctx.previous) {
          // Pages we did fetch and found gone/noindex stay dropped; only unreached ones are carried.
          if (settled.has(prev.path) || prev.status !== 'listed') continue;
          found.set(prev.path, { path: prev.path, hash: prev.hash, alternates: prev.alternates });
          carried++;
        }
        ctx.log.warn(`${options.name ?? 'crawl'}: crawl was cut short (budget/limits/errors); kept ${carried} previously known URLs`);
      }
      return [...found.values()];
    },
  };
}
