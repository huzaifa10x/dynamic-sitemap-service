#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSitemap } from './index.js';
import { writeRoutesManifest } from './scan.js';
const PKG = '@huzaifa10x/dynamic-sitemap-service';
const VENDOR_DIR = 'vendor/dynamic-sitemap-service';
const HELP = `dynamic-sitemap <command>

  init      [--site https://example.com] [--no-vendor] [--force]
            Set up the current Next.js project: config file, sitemap routes, refresh route,
            package.json scripts. Safe to re-run; existing files are kept unless --force
            (sitemap.config.mjs is never overwritten).

  scan      [--out sitemap.routes.mjs] [--app app] [--trailing-slash|--no-trailing-slash]
            Write the static-route manifest. Runs before "next dev" / "next build".

  sync      [--config sitemap.config.mjs]
            Run a sync and print the report (cron-friendly).

  generate  [--config sitemap.config.mjs] [--out public/sitemap.xml]
            Sync and write the XML to disk — for "output: 'export'" sites or cron-refreshed
            static files. Large sites also get sitemaps/<n>.xml files.
`;
const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const flag = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
};
const say = (msg) => console.log(`[sitemap] ${msg}`);
async function loadSitemap() {
    const file = path.resolve(flag('config') ?? 'sitemap.config.mjs');
    const mod = await import(pathToFileURL(file).href);
    const value = mod.sitemap ?? mod.default;
    if (!value)
        throw new Error(`${file} must export the sitemap (createSitemap(...)) or its config as default`);
    return typeof value.sync === 'function' ? value : createSitemap(value);
}
/* --------------------------------- init --------------------------------- */
const configTemplate = (site, trailingSlash) => `// @ts-check
// Sitemap configuration — the only project-specific part of the sitemap service.
// Docs: https://github.com/huzaifa10x/dynamic-sitemap-service
import { apiSource, createSitemap, routesSource } from '${PKG}'
import routes from './sitemap.routes.mjs'

export const sitemap = createSitemap({
  baseUrl: process.env.SITE_URL || '${site}',
  trailingSlash: ${trailingSlash}, // keep in step with next.config

  sources: [
    // Every static page under app/ (manifest refreshed by \`dynamic-sitemap scan\` before dev/build).
    routesSource(routes),

    // Backend records. The loop walks every page / "Load More" batch until the API says there is no more.
    // apiSource({
    //   name: 'cars',
    //   url: 'https://api.example.com/v1/cars',
    //   pagination: { type: 'next-url', nextUrl: 'next_page_url' },          // Laravel style
    //   // pagination: { type: 'page', sizeParam: 'per_page', size: 100, totalPages: 'meta.last_page' },
    //   // pagination: { type: 'cursor', cursor: 'meta.next_cursor' },
    //   // pagination: { type: 'offset', limit: 100, total: 'total' },
    //   items: 'data',
    //   map: (item) => item.published && { path: \`/cars/\${item.slug}\`, updatedAt: item.updated_at },
    //   priority: 0.9,
    //   changefreq: 'daily',
    // }),
  ],

  // Never list private areas.
  exclude: ['/api/**', '/auth/**', '/dashboard/**', '/admin/**', '/login', '/register'],

  rules: [{ match: '/', priority: 1.0, changefreq: 'daily' }],
  defaults: { priority: 0.7, changefreq: 'weekly' },

  // Fetch the pages like a crawler and drop anything that 404s, redirects or is noindex;
  // fingerprint the visible content so edits move lastmod.
  // On a VPS set SITEMAP_VERIFY_ORIGIN=http://127.0.0.1:<port>. SITEMAP_VERIFY=0 turns it off.
  verify: process.env.SITEMAP_VERIFY === '0' ? false : {
    origin: process.env.SITEMAP_VERIFY_ORIGIN,
    budgetMs: 8000,
    recheckAfterMs: 6 * 60 * 60 * 1000,
  },
})

export default sitemap
`;
const xmlRoute = (rel, staticExport, cacheComponents) => `import { createXmlRoutes } from '${PKG}/next'
import { sitemap } from '${rel}'

// Serves /sitemap.xml (styled for browsers by /sitemap.css; search engines read the plain XML).
${cacheComponents ? '// cacheComponents is on: segment config is not allowed, so this runs per request (syncs are throttled by minSyncIntervalMs).' : staticExport ? "export const dynamic = 'force-static'" : '// Regenerated in the background at most once an hour. Must be a literal number.\nexport const revalidate = 3600'}

export const { GET } = createXmlRoutes(sitemap).index
`;
const cssRoute = (rel, cacheComponents) => `import { createXmlRoutes } from '${PKG}/next'
import { sitemap } from '${rel}'

// The stylesheet that makes /sitemap.xml readable in a browser.
${cacheComponents ? '' : "export const dynamic = 'force-static'\n"}
export const { GET } = createXmlRoutes(sitemap).stylesheet
`;
const refreshRoute = (rel, cacheComponents) => `import { createRefreshRoute } from '${PKG}/next'
import { sitemap } from '${rel}'

// POST /api/sitemap/refresh   with   Authorization: Bearer <SITEMAP_REFRESH_SECRET>
// Syncs now and purges the cached /sitemap.xml — for a backend webhook or a cron job.
${cacheComponents ? '' : "export const dynamic = 'force-dynamic'\n"}export const maxDuration = 60

export const { GET, POST } = createRefreshRoute(sitemap)
`;
function init() {
    const cwd = process.cwd();
    const pkgFile = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgFile))
        throw new Error('No package.json here — run this in the root of a Next.js project');
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    const appDir = ['app', 'src/app'].find((d) => fs.existsSync(path.join(cwd, d)));
    if (!appDir)
        throw new Error('No app/ (or src/app/) directory found — this service needs the Next.js App Router');
    const force = has('force');
    const ts = fs.existsSync(path.join(cwd, 'tsconfig.json'));
    const nextConfig = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs']
        .map((f) => {
        try {
            return fs.readFileSync(path.join(cwd, f), 'utf8');
        }
        catch {
            return '';
        }
    })
        .join('\n');
    const trailingSlash = /trailingSlash\s*:\s*true/.test(nextConfig);
    const staticExport = /output\s*:\s*['"]export['"]/.test(nextConfig);
    // Next 16 `cacheComponents` rejects the `dynamic` / `revalidate` segment config.
    const cacheComponents = /cacheComponents\s*:\s*true/.test(nextConfig);
    const site = (flag('site') ?? 'https://example.com').replace(/\/+$/, '');
    const write = (rel, content) => {
        const file = path.join(cwd, rel);
        if (fs.existsSync(file) && !force)
            return say(`kept     ${rel} (exists)`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        say(`created  ${rel}`);
    };
    // 1. Make the package resolvable. Unless it is already a dependency, copy the compiled package
    //    into the project: no registry, token or git access is then needed on any host at deploy time.
    const declared = pkg.dependencies?.[PKG] ?? pkg.devDependencies?.[PKG];
    if (!has('no-vendor') && (!declared || String(declared).startsWith('file:'))) {
        const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
        const target = path.join(cwd, VENDOR_DIR);
        if (path.resolve(packageRoot) !== path.resolve(target)) {
            fs.rmSync(target, { recursive: true, force: true });
            fs.mkdirSync(target, { recursive: true });
            fs.cpSync(path.join(packageRoot, 'dist'), path.join(target, 'dist'), { recursive: true });
            const own = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
            for (const key of ['devDependencies', 'scripts', 'publishConfig', 'files'])
                delete own[key];
            fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(own, null, 2) + '\n');
            for (const doc of ['README.md'])
                if (fs.existsSync(path.join(packageRoot, doc)))
                    fs.copyFileSync(path.join(packageRoot, doc), path.join(target, doc));
            say(`vendored ${VENDOR_DIR} (v${own.version})`);
        }
        pkg.dependencies = { ...pkg.dependencies, [PKG]: `file:./${VENDOR_DIR}` };
    }
    // 2. Scan before dev and build. Written into the scripts themselves (not pre-scripts), because
    //    pnpm and Yarn Berry do not run pre/post scripts.
    pkg.scripts ??= {};
    for (const name of ['dev', 'build']) {
        const current = pkg.scripts[name] ?? `next ${name}`;
        if (!/dynamic-sitemap scan/.test(current) && !/dynamic-sitemap scan/.test(pkg.scripts[`pre${name}`] ?? ''))
            pkg.scripts[name] = `dynamic-sitemap scan && ${current}`;
    }
    pkg.scripts['sitemap:sync'] ??= 'dynamic-sitemap sync';
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
    say('updated  package.json (dependency + scripts)');
    // 3. Project files. Relative imports, so no path alias is assumed.
    const up = '../'.repeat(appDir.split('/').length);
    // The config is the user's own work: never overwritten, not even with --force.
    if (fs.existsSync(path.join(cwd, 'sitemap.config.mjs')))
        say('kept     sitemap.config.mjs (exists)');
    else
        write('sitemap.config.mjs', configTemplate(site, trailingSlash));
    const ext = ts ? 'ts' : 'js';
    const metadataFile = ['js', 'jsx', 'ts', 'tsx'].map((e) => `${appDir}/sitemap.${e}`).find((f) => fs.existsSync(path.join(cwd, f)));
    if (metadataFile && force) {
        // app/sitemap.* and app/sitemap.xml/route.* cannot coexist.
        fs.rmSync(path.join(cwd, metadataFile));
        say(`removed  ${metadataFile} (replaced by ${appDir}/sitemap.xml/route.${ext})`);
    }
    if (metadataFile && !force)
        say(`kept     ${metadataFile} (exists — re-run with --force to switch to the browser-styled XML routes)`);
    else {
        write(`${appDir}/sitemap.xml/route.${ext}`, xmlRoute(`${up}../sitemap.config.mjs`, staticExport, cacheComponents));
        write(`${appDir}/sitemap.css/route.${ext}`, cssRoute(`${up}../sitemap.config.mjs`, cacheComponents));
    }
    if (!staticExport)
        write(`${appDir}/api/sitemap/refresh/route.${ts ? 'ts' : 'js'}`, refreshRoute(`${up}../../../sitemap.config.mjs`, cacheComponents));
    const manifest = writeRoutesManifest('sitemap.routes.mjs', { cwd });
    say(`scanned  ${manifest.routes.length} static routes → sitemap.routes.mjs`);
    const ignoreFile = path.join(cwd, '.gitignore');
    const ignore = fs.existsSync(ignoreFile) ? fs.readFileSync(ignoreFile, 'utf8') : '';
    if (!ignore.includes('.sitemap-state'))
        fs.writeFileSync(ignoreFile, `${ignore.replace(/\n*$/, '\n')}\n# sitemap snapshot (runtime state)\n/.sitemap-state/\n`);
    // A project that git-ignores vendor/ would deploy without the package ("dynamic-sitemap: command not found").
    if (fs.existsSync(path.join(cwd, VENDOR_DIR)) && fs.existsSync(ignoreFile)) {
        const current = fs.readFileSync(ignoreFile, 'utf8');
        const fixed = current.includes('!/vendor/dynamic-sitemap-service/') ? current : current.replace(/^\/?vendor\/?\*{0,2}[ \t]*$/m, '/vendor/*\n!/vendor/dynamic-sitemap-service/');
        if (fixed !== current) {
            fs.writeFileSync(ignoreFile, fixed);
            say('updated  .gitignore (vendor/ was ignored — vendor/dynamic-sitemap-service must be committed)');
        }
    }
    const manager = fs.existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(cwd, 'yarn.lock')) ? 'yarn' : 'npm';
    const todo = [`run \`${manager} install\``];
    if (site === 'https://example.com' && /https:\/\/example\.com/.test(fs.readFileSync(path.join(cwd, 'sitemap.config.mjs'), 'utf8')))
        todo.push('set baseUrl in sitemap.config.mjs (or the SITE_URL env var)');
    todo.push('add your API sources in sitemap.config.mjs');
    for (const stale of ['public/sitemap.xml', 'public/sitemap_index.xml'])
        if (fs.existsSync(path.join(cwd, stale)))
            todo.push(`delete ${stale} — Next will not build while it shadows app/sitemap`);
    if (/next-sitemap/.test(JSON.stringify(pkg.scripts)))
        todo.push('remove the old next-sitemap step from package.json scripts');
    if (!staticExport)
        todo.push('optional: set SITEMAP_REFRESH_SECRET to enable POST /api/sitemap/refresh');
    console.log(`\nNext steps:\n${todo.map((t, i) => `  ${i + 1}. ${t}`).join('\n')}\n`);
}
/* --------------------------------- main --------------------------------- */
async function main() {
    switch (args[0]) {
        case 'init':
            return init();
        case 'scan': {
            const out = flag('out') ?? 'sitemap.routes.mjs';
            const trailingSlash = has('trailing-slash') ? true : has('no-trailing-slash') ? false : undefined;
            const manifest = writeRoutesManifest(out, { appDir: flag('app'), trailingSlash });
            say(`${manifest.routes.length} static routes → ${out}`);
            return;
        }
        case 'sync': {
            const report = await (await loadSitemap()).sync();
            console.log(JSON.stringify(report, null, 2));
            if (report.failedSources.length)
                process.exitCode = 2;
            return;
        }
        case 'generate': {
            const sitemap = await loadSitemap();
            const report = await sitemap.sync();
            const out = path.resolve(flag('out') ?? 'public/sitemap.xml');
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, await sitemap.xml());
            const chunks = await sitemap.chunkCount();
            if (chunks > 1) {
                fs.mkdirSync(path.join(path.dirname(out), 'sitemaps'), { recursive: true });
                for (let id = 0; id < chunks; id++)
                    fs.writeFileSync(path.join(path.dirname(out), 'sitemaps', `${id}.xml`), (await sitemap.chunkXml(id)) ?? '');
            }
            say(`wrote ${report.total} URLs → ${out}${chunks > 1 ? ` (+${chunks} chunk files)` : ''}`);
            if (report.failedSources.length)
                process.exitCode = 2;
            return;
        }
        default:
            console.log(HELP);
            if (args[0] && args[0] !== 'help' && args[0] !== '--help')
                process.exitCode = 1;
    }
}
main().catch((error) => {
    console.error(`[sitemap] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
});
