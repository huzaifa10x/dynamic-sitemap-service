import type { ExcludeReason, VerifyOptions } from './types.js';
import { errorMessage, rawFetch, rethrowFrameworkError, sha1, toDate } from './utils.js';

export const DEFAULT_USER_AGENT = 'SitemapSync/1.0 (+sitemap self-check)';

export type PageVerdict =
  /** 200, HTML, indexable. */
  | { kind: 'ok'; pageHash?: string; lastModified?: Date; links: string[]; alternates: Record<string, string> }
  /** A definite reason to keep the URL out of the sitemap. */
  | { kind: 'excluded'; reason: ExcludeReason; detail: string }
  /** Could not tell (network error, timeout, 5xx, 429). Never removes a URL. */
  | { kind: 'unknown'; detail: string; network: boolean };

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let m; (m = re.exec(tag)); ) out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

const decodeEntities = (s: string): string =>
  s.replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#x3D;/gi, '=').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/gi, "'");

function tags(html: string, name: string): Array<Record<string, string>> {
  return (html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? []).map(attributes);
}

export interface PageFacts {
  noindex: boolean;
  canonical?: string;
  alternates: Record<string, string>;
  links: string[];
  title: string;
  description: string;
}

/** Pull the SEO-relevant facts out of an HTML document (regex based — no DOM dependency). */
export function parsePage(html: string): PageFacts {
  const metas = tags(html, 'meta');
  const linksTags = tags(html, 'link');
  const noindex = metas.some((m) => /^(robots|googlebot)$/i.test(m.name ?? '') && /\b(noindex|none)\b/i.test(m.content ?? ''));
  const canonical = linksTags.find((l) => /\bcanonical\b/i.test(l.rel ?? ''))?.href;
  const alternates: Record<string, string> = {};
  for (const l of linksTags) if (/\balternate\b/i.test(l.rel ?? '') && l.hreflang && l.href) alternates[l.hreflang] = l.href;
  const links = tags(html, 'a')
    .filter((a) => a.href && !/\bnofollow\b/i.test(a.rel ?? ''))
    .map((a) => a.href!);
  return {
    noindex,
    canonical,
    alternates,
    links,
    title: decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? ''),
    description: metas.find((m) => m.name?.toLowerCase() === 'description')?.content ?? '',
  };
}

/**
 * Fingerprint of what a visitor reads: title + meta description + visible text of <main> (or <body>).
 * Scripts, styles, markup and attribute noise (build ids, chunk hashes, nonces) are ignored, so a
 * redeploy that changes no content yields the same hash.
 */
export function hashPage(html: string, facts: PageFacts = parsePage(html)): string {
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1] ?? /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const text = main
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return sha1(`${facts.title}\n${facts.description}\n${text}`);
}

/** A Last-Modified equal to "now" just means the page was rendered on demand — it says nothing about the content. */
const staleEnough = (date: Date | undefined): Date | undefined => (date && Date.now() - date.getTime() > 60_000 ? date : undefined);

const samePath = (a: string, b: string, loose: boolean): boolean => {
  const clean = (p: string) => {
    let out = p;
    try {
      out = decodeURI(p);
    } catch {}
    return loose ? out.replace(/\/$/, '') : out;
  };
  return clean(a) === clean(b);
};

/** Fetch one page the way a search engine would and decide whether it belongs in a sitemap. */
export async function inspectPage(path: string, origin: string, options: VerifyOptions = {}, doFetch: typeof fetch = rawFetch): Promise<PageVerdict> {
  const url = origin + path;
  let res: Response;
  try {
    res = await doFetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': options.userAgent ?? DEFAULT_USER_AGENT, accept: 'text/html,application/xhtml+xml', ...options.headers },
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
  } catch (error) {
    rethrowFrameworkError(error);
    return { kind: 'unknown', detail: errorMessage(error), network: true };
  }

  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    return { kind: 'excluded', reason: 'redirect', detail: `${res.status} → ${res.headers.get('location') ?? '?'}` };
  }
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => {});
    return { kind: 'excluded', reason: 'gone', detail: `HTTP ${res.status}` };
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    // 401/403 (bot protection), 429 and 5xx say nothing about the page itself — never remove a URL for them.
    return { kind: 'unknown', detail: `HTTP ${res.status}`, network: false };
  }
  if (/\b(noindex|none)\b/i.test(res.headers.get('x-robots-tag') ?? '')) {
    await res.body?.cancel().catch(() => {});
    return { kind: 'excluded', reason: 'noindex', detail: 'X-Robots-Tag' };
  }
  const type = res.headers.get('content-type') ?? '';
  if (type && !/html/i.test(type)) {
    await res.body?.cancel().catch(() => {});
    return { kind: 'excluded', reason: 'not-html', detail: type };
  }

  let html: string;
  try {
    html = await res.text();
  } catch (error) {
    return { kind: 'unknown', detail: errorMessage(error), network: true };
  }
  const facts = parsePage(html);
  if (facts.noindex) return { kind: 'excluded', reason: 'noindex', detail: 'meta robots' };

  const mode = options.canonical ?? 'loose';
  if (mode !== 'ignore' && facts.canonical) {
    try {
      const canonicalPath = new URL(facts.canonical, url).pathname;
      if (!samePath(canonicalPath, path, mode === 'loose')) return { kind: 'excluded', reason: 'canonical', detail: `canonical → ${facts.canonical}` };
    } catch {}
  }

  const hash = options.hash ?? true;
  return {
    kind: 'ok',
    pageHash: hash === false ? undefined : typeof hash === 'function' ? hash(html, path) : hashPage(html, facts),
    lastModified: staleEnough(toDate(res.headers.get('last-modified'))),
    links: facts.links,
    alternates: facts.alternates,
  };
}
