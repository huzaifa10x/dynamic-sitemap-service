import type { SitemapUrl } from './types.js';

const esc = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const pi = (stylesheet?: string): string[] =>
  stylesheet ? [`<?xml-stylesheet type="${/\.xslt?$/i.test(stylesheet) ? 'text/xsl' : 'text/css'}" href="${esc(stylesheet)}"?>`] : [];

/**
 * A `<urlset>` document. hreflang and image namespaces are only declared when used.
 * `stylesheet` adds an `<?xml-stylesheet?>` instruction so browsers show a readable table
 * (search engines ignore it). `hreflang: false` leaves the `xhtml:link` alternates out — with no
 * stylesheet either, browsers then show their built-in XML tree.
 */
export function buildUrlsetXml(urls: SitemapUrl[], stylesheet?: string, hreflang = true): string {
  const hasAlternates = hreflang && urls.some((u) => u.alternates);
  const hasImages = urls.some((u) => u.images?.length);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    ...pi(stylesheet),
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"' +
      (hasAlternates ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : '') +
      (hasImages ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : '') +
      '>',
  ];
  for (const u of urls) {
    lines.push('<url>', `<loc>${esc(u.url)}</loc>`);
    for (const [lang, href] of Object.entries((hreflang && u.alternates?.languages) || {}))
      lines.push(`<xhtml:link rel="alternate" hreflang="${esc(lang)}" href="${esc(href)}" />`);
    if (u.lastModified) lines.push(`<lastmod>${esc(u.lastModified)}</lastmod>`);
    if (u.changeFrequency) lines.push(`<changefreq>${u.changeFrequency}</changefreq>`);
    if (u.priority !== undefined) lines.push(`<priority>${u.priority.toFixed(1)}</priority>`);
    for (const image of u.images ?? []) lines.push(`<image:image><image:loc>${esc(image)}</image:loc></image:image>`);
    lines.push('</url>');
  }
  lines.push('</urlset>');
  return lines.join('\n') + '\n';
}

/** A `<sitemapindex>` document pointing at the chunk files. */
export function buildIndexXml(sitemaps: Array<{ url: string; lastModified?: string }>, stylesheet?: string): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', ...pi(stylesheet), '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  for (const s of sitemaps) lines.push('<sitemap>', `<loc>${esc(s.url)}</loc>`, ...(s.lastModified ? [`<lastmod>${esc(s.lastModified)}</lastmod>`] : []), '</sitemap>');
  lines.push('</sitemapindex>');
  return lines.join('\n') + '\n';
}

/**
 * CSS that lays the sitemap out as a readable table when a person opens it in a browser. Without a
 * stylesheet Chrome shows a sitemap containing hreflang links as one run of plain text.
 * (CSS rather than XSL: browsers have removed XSLT. Search engines ignore the stylesheet either way.)
 */
export const SITEMAP_CSS = `:root { background: #f5f7fa; }
urlset, sitemapindex {
  display: table; border-collapse: collapse; counter-reset: n;
  width: calc(100% - 32px); max-width: 1200px; margin: 0 auto 48px;
  font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #1f2933; background: #fff;
}
urlset::before, sitemapindex::before {
  display: table-caption; padding: 24px 0 14px; background: #f5f7fa;
  font-size: 20px; font-weight: 600; white-space: pre-line;
  content: "XML Sitemap";
}
sitemapindex::before { content: "XML Sitemap Index"; }
urlset::after, sitemapindex::after {
  display: table-caption; caption-side: bottom; padding: 12px 0; background: #f5f7fa; color: #52606d;
  content: counter(n) " URLs · generated for search engines";
}
sitemapindex::after { content: counter(n) " sitemaps · generated for search engines"; }
url, sitemap { display: table-row; counter-increment: n; }
url:nth-child(even), sitemap:nth-child(even) { background: #fafbfc; }
url::before, sitemap::before {
  display: table-cell; content: counter(n); padding: 8px 12px; text-align: right;
  color: #9aa5b1; border-bottom: 1px solid #eef0f3; width: 1%;
}
loc, lastmod, changefreq, priority {
  display: table-cell; padding: 8px 12px; border-bottom: 1px solid #eef0f3; vertical-align: top;
}
loc { color: #0b5fff; word-break: break-all; }
lastmod, changefreq, priority { color: #52606d; white-space: nowrap; width: 1%; }
url > *:not(loc):not(lastmod):not(changefreq):not(priority) { display: none; }
`;
