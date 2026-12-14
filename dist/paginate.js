import { errorMessage, fetchRetry, hashOf, select } from './utils.js';
export class PaginationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'PaginationError';
    }
}
function withParams(url, params) {
    const u = new URL(url);
    for (const [key, value] of Object.entries(params))
        if (value !== undefined)
            u.searchParams.set(key, String(value));
    return u.toString();
}
/**
 * Walk a paginated endpoint to the very end and return every record.
 *
 * All-or-nothing: any failed request, loop, or exceeded guard throws, so callers never mistake a
 * partial list for the full dataset (which would wrongly drop the missing URLs from the sitemap).
 */
export async function fetchAllPages(options) {
    const { pagination: p, maxPages = 1000, maxItems = 500_000, maxDurationMs = 120_000, delayMs = 0, pinOrigin = true } = options;
    const started = Date.now();
    const origin = new URL(options.url).origin;
    const all = [];
    const seenUrls = new Set();
    const seenCursors = new Set();
    let previousBatchHash;
    let page = p.type === 'page' ? (p.start ?? 1) : 1;
    let offset = 0;
    let url = options.url;
    if (p.type === 'page')
        url = withParams(url, { [p.param ?? 'page']: page, [p.sizeParam ?? 'per_page']: p.size });
    if (p.type === 'offset')
        url = withParams(url, { [p.param ?? 'offset']: 0, [p.limitParam ?? 'limit']: p.limit });
    for (let requests = 1; url; requests++) {
        if (requests > maxPages)
            throw new PaginationError(`Stopped after ${maxPages} requests (maxPages) — raise the limit or check the pagination config: ${options.url}`);
        if (Date.now() - started > maxDurationMs)
            throw new PaginationError(`Pagination exceeded ${maxDurationMs} ms: ${options.url}`);
        if (seenUrls.has(url))
            throw new PaginationError(`Pagination loop: the API pointed back to an already fetched URL: ${url}`);
        seenUrls.add(url);
        const res = await fetchRetry(url, { ...options.init, headers: { accept: 'application/json', ...options.headers } }, options);
        if (!res.ok)
            throw new PaginationError(`HTTP ${res.status} from ${url}`);
        let body;
        try {
            body = await res.json();
        }
        catch (error) {
            throw new PaginationError(`Invalid JSON from ${url}: ${errorMessage(error)}`);
        }
        const batch = options.items ? select(body, options.items) : Array.isArray(body) ? body : body?.data;
        if (!Array.isArray(batch))
            throw new PaginationError(`No array of items found in the response of ${url} — check the "items" option`);
        // An API that ignores the page parameter returns the same batch forever.
        const batchHash = batch.length ? hashOf(batch) : undefined;
        if (batchHash && batchHash === previousBatchHash)
            throw new PaginationError(`Pagination loop: two consecutive batches are identical at ${url}`);
        previousBatchHash = batchHash;
        all.push(...batch);
        options.onPage?.({ page: requests, url, count: batch.length, total: all.length });
        if (all.length > maxItems)
            throw new PaginationError(`Collected more than ${maxItems} items (maxItems): ${options.url}`);
        let next = null;
        switch (p.type) {
            case 'none':
                break;
            case 'page': {
                const totalPages = select(body, p.totalPages);
                const hasMore = p.hasMore === undefined ? undefined : Boolean(select(body, p.hasMore));
                const done = batch.length === 0 || hasMore === false || (totalPages !== undefined && page >= Number(totalPages));
                if (!done)
                    next = withParams(url, { [p.param ?? 'page']: ++page });
                break;
            }
            case 'offset': {
                offset += batch.length;
                const total = select(body, p.total);
                const done = batch.length === 0 || (total !== undefined ? offset >= Number(total) : batch.length < p.limit);
                if (!done)
                    next = withParams(url, { [p.param ?? 'offset']: offset });
                break;
            }
            case 'cursor': {
                const cursor = select(body, p.cursor);
                const hasMore = p.hasMore === undefined ? true : Boolean(select(body, p.hasMore));
                if (cursor !== null && cursor !== undefined && cursor !== '' && hasMore) {
                    const key = String(cursor);
                    if (seenCursors.has(key))
                        throw new PaginationError(`Pagination loop: cursor "${key}" was returned twice by ${options.url}`);
                    seenCursors.add(key);
                    next = withParams(url, { [p.param ?? 'cursor']: key });
                }
                break;
            }
            case 'next-url': {
                const raw = select(body, p.nextUrl);
                if (raw) {
                    const resolved = new URL(String(raw), url);
                    next = pinOrigin ? origin + resolved.pathname + resolved.search : resolved.toString();
                }
                break;
            }
            case 'custom':
                next = p.next({ response: body, url, page: requests, itemCount: all.length });
                break;
        }
        url = next ?? null;
        if (url && delayMs > 0)
            await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return all;
}
