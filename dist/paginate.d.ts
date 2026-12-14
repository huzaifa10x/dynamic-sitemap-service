import { type RetryOptions, type Selector } from './utils.js';
/**
 * How to get from one batch to the next. Selectors are dot-paths into the JSON response
 * (`meta.next_cursor`) or functions of the response.
 */
export type Pagination = 
/** One request returns everything. */
{
    type: 'none';
}
/** `?page=1,2,3…` — stops on an empty batch, or earlier if `totalPages` / `hasMore` say so. */
 | {
    type: 'page';
    param?: string;
    start?: number;
    sizeParam?: string;
    size?: number;
    totalPages?: Selector<number>;
    hasMore?: Selector<unknown>;
}
/** `?offset=0,100,200…` — stops on an empty/short batch, or when `total` is reached. */
 | {
    type: 'offset';
    param?: string;
    limitParam?: string;
    limit: number;
    total?: Selector<number>;
}
/** `?cursor=…` — the response carries the cursor for the next batch; a missing one ends the loop. */
 | {
    type: 'cursor';
    param?: string;
    cursor: Selector<string | number | null | undefined>;
    hasMore?: Selector<unknown>;
}
/** The response carries the full URL of the next batch (Laravel `next_page_url`, `links.next`). */
 | {
    type: 'next-url';
    nextUrl: Selector<string | null | undefined>;
}
/** Anything else: return the next URL, or null when done. */
 | {
    type: 'custom';
    next: (state: {
        response: any;
        url: string;
        page: number;
        itemCount: number;
    }) => string | null | undefined;
};
export interface PaginateOptions<T = any> extends RetryOptions {
    /** First request URL. */
    url: string;
    pagination: Pagination;
    /** Where the array of records sits in the response. Default: `data` (or the response itself if it is an array). */
    items?: Selector<T[]>;
    headers?: Record<string, string>;
    /** Extra fetch options (method, body, `cache`, `next`…). */
    init?: RequestInit;
    /** Hard stop on the number of requests. Exceeding it is an error, not a silent truncation. Default 1000. */
    maxPages?: number;
    /** Hard stop on collected records. Default 500 000. */
    maxItems?: number;
    /** Abort when the whole loop takes longer than this. Default 120 000 ms. */
    maxDurationMs?: number;
    /** Pause between requests, to be gentle on the API. Default 0. */
    delayMs?: number;
    /**
     * Keep following `next-url` links on the origin of the first request (APIs behind a proxy often return
     * `http://` or internal hosts). Default true.
     */
    pinOrigin?: boolean;
    /** Called after each batch. */
    onPage?: (info: {
        page: number;
        url: string;
        count: number;
        total: number;
    }) => void;
}
export declare class PaginationError extends Error {
    constructor(message: string);
}
/**
 * Walk a paginated endpoint to the very end and return every record.
 *
 * All-or-nothing: any failed request, loop, or exceeded guard throws, so callers never mistake a
 * partial list for the full dataset (which would wrongly drop the missing URLs from the sitemap).
 */
export declare function fetchAllPages<T = any>(options: PaginateOptions<T>): Promise<T[]>;
