import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { apiSource, crawlSource, createSitemap, fetchAllPages, fileStore, memoryStore, staticSource } from '../dist/index.js';
import { scanAppRoutes } from '../dist/scan.js';

/* A fake backend + fake site in one server; tests mutate `db` to simulate edits. */
const db = {
  cars: [],
  apiDown: false,
  pages: {}, // path -> { status, html, location }
  hits: 0,
};
const page = (body, head = '') => ({ status: 200, html: `<html><head><title>T</title>${head}</head><body><nav>menu</nav><main>${body}</main><script>window.build="${Math.random()}"</script></body></html>` });
let base;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, base);
  db.hits++;
  const json = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (url.pathname.startsWith('/api/') && db.apiDown) return json({ error: 'down' }, 500);
  if (url.pathname === '/api/cars') {
    // Laravel-style: 9 per page, next_page_url on a "wrong" internal host
    const n = Number(url.searchParams.get('page') ?? 1);
    const items = db.cars.slice((n - 1) * 9, n * 9);
    return json({ success: true, data: items, next_page_url: n * 9 < db.cars.length ? `http://internal.invalid/api/cars?page=${n + 1}` : null });
  }
  if (url.pathname === '/api/cursor') {
    const at = Number(url.searchParams.get('cursor') ?? 0);
    return json({ items: db.cars.slice(at, at + 10), meta: { next: at + 10 < db.cars.length ? at + 10 : null } });
  }
  if (url.pathname === '/api/offset') {
    const at = Number(url.searchParams.get('offset') ?? 0);
    return json({ data: db.cars.slice(at, at + Number(url.searchParams.get('limit'))), total: db.cars.length });
  }
  if (url.pathname === '/api/stuck') return json({ data: db.cars.slice(0, 3) }); // ignores ?page
  if (url.pathname === '/api/loop') return json({ data: [{ id: url.searchParams.get('page') ?? '1' }], next_page_url: url.searchParams.get('page') === '2' ? '/api/loop?page=1' : '/api/loop?page=2' });
  if (url.pathname === '/api/breaks') return Number(url.searchParams.get('page') ?? 1) === 2 ? json({}, 500) : json({ data: [{ id: 1 }], next_page_url: '/api/breaks?page=2' });
  const p = db.pages[url.pathname];
  if (!p) return res.writeHead(404, { 'content-type': 'text/html' }).end('<html><head><meta name="robots" content="noindex"/></head><body>404</body></html>');
  if (p.location) return res.writeHead(p.status, { location: p.location }).end();
  res.writeHead(p.status, { 'content-type': 'text/html; charset=utf-8' }).end(p.html);
});
before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const makeCars = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, slug: `car-${i + 1}`, status: 1, updated_at: '2026-01-01T00:00:00.000000Z' }));
const quick = { retries: 1, retryDelayMs: 1 };
const carsSource = () =>
  apiSource({
    name: 'cars',
    url: () => `${base}/api/cars`,
    pagination: { type: 'next-url', nextUrl: 'next_page_url' },
    map: (car) => car.status === 1 && { path: `/car-rentals/${car.slug}`, updatedAt: car.updated_at },
    ...quick,
  });
const site = (extra = {}) =>
  createSitemap({ baseUrl: 'https://example.com', trailingSlash: true, sources: [carsSource()], store: memoryStore(), logger: false, minSyncIntervalMs: 0, ...extra });

test('fetchAllPages walks every batch for each pagination style', async () => {
  db.cars = makeCars(25);
  const nextUrl = await fetchAllPages({ url: `${base}/api/cars`, pagination: { type: 'next-url', nextUrl: 'next_page_url' } });
  const paged = await fetchAllPages({ url: `${base}/api/cars`, pagination: { type: 'page' } });
  const cursor = await fetchAllPages({ url: `${base}/api/cursor`, items: 'items', pagination: { type: 'cursor', cursor: 'meta.next' } });
  const offset = await fetchAllPages({ url: `${base}/api/offset`, pagination: { type: 'offset', limit: 7, total: 'total' } });
  for (const list of [nextUrl, paged, cursor, offset]) assert.deepEqual(list.map((c) => c.id), db.cars.map((c) => c.id));
});

test('fetchAllPages refuses loops and partial results', async () => {
  db.cars = makeCars(25);
  await assert.rejects(fetchAllPages({ url: `${base}/api/stuck`, pagination: { type: 'page' } }), /identical/);
  await assert.rejects(fetchAllPages({ url: `${base}/api/loop`, pagination: { type: 'next-url', nextUrl: 'next_page_url' } }), /already fetched/);
  await assert.rejects(fetchAllPages({ url: `${base}/api/breaks`, pagination: { type: 'next-url', nextUrl: 'next_page_url' }, ...quick }), /HTTP 500/);
  await assert.rejects(fetchAllPages({ url: `${base}/api/cars`, pagination: { type: 'page' }, maxPages: 2 }), /maxPages/);
});

test('add / modify / remove are detected and lastmod follows the record', async () => {
  db.cars = makeCars(25);
  const sitemap = site();
  let report = await sitemap.sync();
  assert.equal(report.total, 25);
  assert.equal(report.added.length, 25);
  let urls = await sitemap.urls();
  assert.equal(urls[0].url, 'https://example.com/car-rentals/car-1/');
  assert.equal(urls[0].lastModified, '2026-01-01T00:00:00.000Z');

  report = await sitemap.sync(); // nothing changed
  assert.deepEqual([report.added, report.removed, report.modified], [[], [], []]);

  db.cars.push({ id: 26, slug: 'car-26', status: 1, updated_at: '2026-02-02T00:00:00Z' });
  db.cars[0].updated_at = '2026-03-03T00:00:00Z';
  db.cars[1].status = 0; // unpublished
  db.cars.splice(2, 1); // deleted
  report = await sitemap.sync();
  assert.deepEqual(report.added, ['/car-rentals/car-26/']);
  assert.deepEqual(report.modified, ['/car-rentals/car-1/']);
  assert.deepEqual(report.removed.sort(), ['/car-rentals/car-2/', '/car-rentals/car-3/']);
  urls = await sitemap.urls();
  assert.equal(urls.find((u) => u.url.endsWith('/car-1/')).lastModified, '2026-03-03T00:00:00.000Z');
});

test('records without timestamps get lastmod from fingerprint changes only', async () => {
  db.cars = makeCars(3).map(({ updated_at, ...car }) => ({ ...car, price: 100 }));
  const sitemap = site();
  await sitemap.sync();
  const first = Object.fromEntries((await sitemap.urls()).map((u) => [u.url, u.lastModified]));
  await new Promise((r) => setTimeout(r, 15));
  db.cars[1].price = 120;
  const report = await sitemap.sync();
  assert.deepEqual(report.modified, ['/car-rentals/car-2/']);
  const second = Object.fromEntries((await sitemap.urls()).map((u) => [u.url, u.lastModified]));
  assert.equal(second['https://example.com/car-rentals/car-1/'], first['https://example.com/car-rentals/car-1/']);
  assert.ok(second['https://example.com/car-rentals/car-2/'] > first['https://example.com/car-rentals/car-2/']);
});

test('a failing API keeps the previous URLs; with no snapshot the sync fails loudly', async () => {
  db.cars = makeCars(12);
  const sitemap = site();
  await sitemap.sync();
  db.apiDown = true;
  const report = await sitemap.sync();
  assert.equal(report.total, 12);
  assert.deepEqual(report.removed, []);
  assert.equal(report.failedSources[0].action, 'kept-previous');
  await assert.rejects(site().sync(), /no previous snapshot/);
  db.apiDown = false;
});

test('mass removal is held for one sync, then accepted', async () => {
  db.cars = makeCars(20);
  const sitemap = site();
  await sitemap.sync();
  db.cars = db.cars.slice(0, 4);
  let report = await sitemap.sync();
  assert.equal(report.total, 20);
  assert.deepEqual(report.heldSources, ['cars']);
  report = await sitemap.sync();
  assert.equal(report.total, 4);
  assert.equal(report.removed.length, 16);
});

test('verification drops 404 / redirect / noindex / foreign canonical and hashes visible content', async () => {
  db.pages = {
    '/ok/': page('hello', '<link rel="canonical" href="https://example.com/ok"/>'),
    '/noindex/': page('x', '<meta content="noindex, follow" name="robots">'),
    '/moved/': { status: 308, location: '/ok/' },
    '/dupe/': page('x', '<link rel="canonical" href="https://example.com/ok/">'),
  };
  const sitemap = site({ sources: [staticSource(['/ok/', '/noindex/', '/moved/', '/dupe/', '/missing/'])], verify: { origin: base } });
  let report = await sitemap.sync();
  assert.deepEqual((await sitemap.urls()).map((u) => u.url), ['https://example.com/ok/']);
  assert.deepEqual(Object.fromEntries(report.excluded.map((e) => [e.path, e.reason])), { '/noindex/': 'noindex', '/moved/': 'redirect', '/dupe/': 'canonical', '/missing/': 'gone' });
  const before = (await sitemap.urls())[0].lastModified;

  await new Promise((r) => setTimeout(r, 15));
  db.pages['/ok/'] = page('hello'); // new random script content, same text → not a change
  report = await sitemap.sync();
  assert.deepEqual(report.modified, []);

  db.pages['/ok/'] = page('hello world');
  db.pages['/noindex/'] = page('now indexable');
  report = await sitemap.sync();
  assert.deepEqual(report.modified, ['/ok/']);
  assert.deepEqual(report.added, ['/noindex/']);
  assert.ok((await sitemap.urls()).find((u) => u.url.endsWith('/ok/')).lastModified > before);

  // site down: nothing is removed
  const offline = site({ sources: [staticSource(['/ok/'])], verify: { origin: 'http://127.0.0.1:9', timeoutMs: 500 } });
  assert.equal((await offline.sync()).total, 1);
});

test('crawlSource discovers linked pages and skips noindex ones', async () => {
  db.pages = {
    '/': page('<a href="/a/">a</a> <a href="/private/">p</a> <a href="https://other.com/x">ext</a> <a href="/a/?sort=1">q</a>'),
    '/a/': page('<a href="/b">b</a>'),
    '/b/': page('leaf'),
    '/b': { status: 308, location: '/b/' },
    '/private/': page('x', '<meta name="robots" content="noindex">'),
    '/orphan/': page('never linked'),
  };
  const sitemap = site({ sources: [crawlSource({ origin: base })] });
  await sitemap.sync();
  assert.deepEqual((await sitemap.urls()).map((u) => new URL(u.url).pathname), ['/', '/a/', '/b/']);
});

test('locales are paired with hreflang and XML is well formed', async () => {
  const sitemap = site({
    sources: [staticSource(['/', '/ar', '/about-us', '/ar/about-us', '/faq', '/dashboard/x'], { priority: 0.8 })],
    locales: { en: '/', ar: '/ar/' },
    defaultLocale: 'en',
    exclude: ['/dashboard/**'],
    rules: [{ match: '/', priority: 1 }],
    lastmodFormat: 'date',
  });
  await sitemap.sync();
  const xml = await sitemap.xml();
  assert.equal((xml.match(/<url>/g) ?? []).length, 5);
  assert.match(xml, /<loc>https:\/\/example\.com\/ar\/about-us\/<\/loc>\n<xhtml:link rel="alternate" hreflang="en" href="https:\/\/example\.com\/about-us\/" \/>/);
  assert.match(xml, /hreflang="x-default" href="https:\/\/example\.com\/"/);
  assert.match(xml, /<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/);
  assert.doesNotMatch(xml, /dashboard/);
  const chunked = site({ sources: [staticSource(['/a', '/b', '/c'])], chunkSize: 2 });
  assert.match(await chunked.xml(), /<sitemapindex[\s\S]*sitemaps\/1\.xml/);
  assert.deepEqual(await chunked.generateSitemaps(), [{ id: 0 }, { id: 1 }]);
  assert.equal((await chunked.handler({ id: Promise.resolve('1') })).length, 1);
});

test('fileStore persists across instances and scanAppRoutes maps the app directory', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-test-'));
  db.cars = makeCars(3);
  await site({ store: fileStore({ dir }) }).sync();
  const report = await site({ store: fileStore({ dir }) }).sync();
  assert.deepEqual(report.added, []); // second "process" saw the first one's snapshot

  const app = path.join(dir, 'app');
  for (const p of ['', 'about', '(marketing)/pricing', 'blog/[slug]', 'dashboard/@modal/x', '_lib', 'api/x'])
    fs.mkdirSync(path.join(app, p), { recursive: true });
  for (const p of ['page.tsx', 'about/page.js', '(marketing)/pricing/page.mdx', 'blog/[slug]/page.js', 'dashboard/@modal/x/page.js', '_lib/page.js', 'api/x/route.js'])
    fs.writeFileSync(path.join(app, p), p);
  const first = scanAppRoutes({ cwd: dir, trailingSlash: true, now: new Date('2026-01-01') });
  assert.deepEqual(first.routes.map((r) => r.path), ['/', '/about/', '/pricing/']);
  fs.writeFileSync(path.join(app, 'about/page.js'), 'edited');
  const second = scanAppRoutes({ cwd: dir, trailingSlash: true, previous: first, now: new Date('2026-06-01') });
  assert.equal(second.routes[0].lastmod, '2026-01-01T00:00:00.000Z');
  assert.equal(second.routes[1].lastmod, '2026-06-01T00:00:00.000Z');
});

test('a config change (trailingSlash, exclude) takes effect at once and never leaves stale duplicates', async () => {
  const store = memoryStore();
  const pages = Array.from({ length: 12 }, (_, i) => `/p${i}/`).concat(['/dashboard/a/', '/dashboard/b/']);
  await site({ sources: [staticSource(pages)], store }).sync();
  const report = await site({ sources: [staticSource(pages)], store, trailingSlash: false, exclude: ['/dashboard/**'] }).sync();
  assert.equal(report.total, 12);
  assert.deepEqual(report.heldSources, []);
  assert.ok(report.removed.includes('/p0/') && report.added.includes('/p0'));
});

test('stylesheet instruction is added only on request', async () => {
  const sitemap = site({ sources: [staticSource(['/a'])] });
  await sitemap.sync();
  assert.match(await sitemap.xml({ stylesheet: '/sitemap.css' }), /^<\?xml version="1.0" encoding="UTF-8"\?>\n<\?xml-stylesheet type="text\/css" href="\/sitemap.css"\?>\n<urlset/);
  assert.doesNotMatch(await sitemap.xml(), /xml-stylesheet/);
});
