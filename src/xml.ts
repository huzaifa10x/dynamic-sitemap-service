import type { SitemapUrl } from './types.js';

const esc = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** A `<urlset>` document. hreflang and image namespaces are only declared when used. */
export function buildUrlsetXml(urls: SitemapUrl[]): string {
  const hasAlternates = urls.some((u) => u.alternates);
  const hasImages = urls.some((u) => u.images?.length);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"' +
      (hasAlternates ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : '') +
      (hasImages ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : '') +
      '>',
  ];
  for (const u of urls) {
    lines.push('<url>', `<loc>${esc(u.url)}</loc>`);
    for (const [lang, href] of Object.entries(u.alternates?.languages ?? {}))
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
export function buildIndexXml(sitemaps: Array<{ url: string; lastModified?: string }>): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  for (const s of sitemaps) lines.push('<sitemap>', `<loc>${esc(s.url)}</loc>`, ...(s.lastModified ? [`<lastmod>${esc(s.lastModified)}</lastmod>`] : []), '</sitemap>');
  lines.push('</sitemapindex>');
  return lines.join('\n') + '\n';
}
