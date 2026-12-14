import type { SitemapUrl } from './types.js';
/**
 * A `<urlset>` document. hreflang and image namespaces are only declared when used.
 * `stylesheet` adds an `<?xml-stylesheet?>` instruction so browsers show a readable table
 * (search engines ignore it). `hreflang: false` leaves the `xhtml:link` alternates out — with no
 * stylesheet either, browsers then show their built-in XML tree.
 */
export declare function buildUrlsetXml(urls: SitemapUrl[], stylesheet?: string, hreflang?: boolean): string;
/** A `<sitemapindex>` document pointing at the chunk files. */
export declare function buildIndexXml(sitemaps: Array<{
    url: string;
    lastModified?: string;
}>, stylesheet?: string): string;
/**
 * CSS that lays the sitemap out as a readable table when a person opens it in a browser. Without a
 * stylesheet Chrome shows a sitemap containing hreflang links as one run of plain text.
 * (CSS rather than XSL: browsers have removed XSLT. Search engines ignore the stylesheet either way.)
 */
export declare const SITEMAP_CSS = ":root { background: #f5f7fa; }\nurlset, sitemapindex {\n  display: table; border-collapse: collapse; counter-reset: n;\n  width: calc(100% - 32px); max-width: 1200px; margin: 0 auto 48px;\n  font: 14px/1.5 -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, Helvetica, Arial, sans-serif;\n  color: #1f2933; background: #fff;\n}\nurlset::before, sitemapindex::before {\n  display: table-caption; padding: 24px 0 14px; background: #f5f7fa;\n  font-size: 20px; font-weight: 600; white-space: pre-line;\n  content: \"XML Sitemap\";\n}\nsitemapindex::before { content: \"XML Sitemap Index\"; }\nurlset::after, sitemapindex::after {\n  display: table-caption; caption-side: bottom; padding: 12px 0; background: #f5f7fa; color: #52606d;\n  content: counter(n) \" URLs \u00B7 generated for search engines\";\n}\nsitemapindex::after { content: counter(n) \" sitemaps \u00B7 generated for search engines\"; }\nurl, sitemap { display: table-row; counter-increment: n; }\nurl:nth-child(even), sitemap:nth-child(even) { background: #fafbfc; }\nurl::before, sitemap::before {\n  display: table-cell; content: counter(n); padding: 8px 12px; text-align: right;\n  color: #9aa5b1; border-bottom: 1px solid #eef0f3; width: 1%;\n}\nloc, lastmod, changefreq, priority {\n  display: table-cell; padding: 8px 12px; border-bottom: 1px solid #eef0f3; vertical-align: top;\n}\nloc { color: #0b5fff; word-break: break-all; }\nlastmod, changefreq, priority { color: #52606d; white-space: nowrap; width: 1%; }\nurl > *:not(loc):not(lastmod):not(changefreq):not(priority) { display: none; }\n";
