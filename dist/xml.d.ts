import type { SitemapUrl } from './types.js';
/** A `<urlset>` document. hreflang and image namespaces are only declared when used. */
export declare function buildUrlsetXml(urls: SitemapUrl[]): string;
/** A `<sitemapindex>` document pointing at the chunk files. */
export declare function buildIndexXml(sitemaps: Array<{
    url: string;
    lastModified?: string;
}>): string;
