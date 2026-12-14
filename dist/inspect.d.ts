import type { ExcludeReason, VerifyOptions } from './types.js';
export declare const DEFAULT_USER_AGENT = "SitemapSync/1.0 (+sitemap self-check)";
export type PageVerdict = 
/** 200, HTML, indexable. */
{
    kind: 'ok';
    pageHash?: string;
    lastModified?: Date;
    links: string[];
    alternates: Record<string, string>;
}
/** A definite reason to keep the URL out of the sitemap. */
 | {
    kind: 'excluded';
    reason: ExcludeReason;
    detail: string;
}
/** Could not tell (network error, timeout, 5xx, 429). Never removes a URL. */
 | {
    kind: 'unknown';
    detail: string;
    network: boolean;
};
export interface PageFacts {
    noindex: boolean;
    canonical?: string;
    alternates: Record<string, string>;
    links: string[];
    title: string;
    description: string;
}
/** Pull the SEO-relevant facts out of an HTML document (regex based — no DOM dependency). */
export declare function parsePage(html: string): PageFacts;
/**
 * Fingerprint of what a visitor reads: title + meta description + visible text of <main> (or <body>).
 * Scripts, styles, markup and attribute noise (build ids, chunk hashes, nonces) are ignored, so a
 * redeploy that changes no content yields the same hash.
 */
export declare function hashPage(html: string, facts?: PageFacts): string;
/** Fetch one page the way a search engine would and decide whether it belongs in a sitemap. */
export declare function inspectPage(path: string, origin: string, options?: VerifyOptions, doFetch?: typeof fetch): Promise<PageVerdict>;
