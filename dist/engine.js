import { inspectPage } from './inspect.js';
import { errorMessage, matches, matchesAny, normalizePath, pool, rawFetch, rethrowFrameworkError, toDate } from './utils.js';
const cleanBase = (baseUrl) => baseUrl.replace(/\/+$/, '');
function verifyOptions(config) {
    const v = config.verify;
    if (!v)
        return { enabled: false };
    return v === true ? { enabled: true } : { ...v, enabled: v.enabled ?? true };
}
/** Link URLs that exist under several locale prefixes: /about/ + /ar/about/ → hreflang pair. */
function linkLocales(candidates, config) {
    if (!config.locales)
        return;
    const norm = (p) => normalizePath(p, cleanBase(config.baseUrl), true) ?? '/';
    const prefixes = Object.entries(config.locales)
        .map(([locale, prefix]) => ({ locale, prefix: norm(prefix) }))
        .sort((a, b) => b.prefix.length - a.prefix.length); // most specific first; "/" matches last
    const groups = new Map();
    for (const { path } of candidates.values()) {
        const withSlash = path.endsWith('/') ? path : `${path}/`;
        const hit = prefixes.find((p) => withSlash.startsWith(p.prefix));
        if (!hit)
            continue;
        const rest = withSlash.slice(hit.prefix.length);
        const group = groups.get(rest) ?? {};
        group[hit.locale] ??= path;
        groups.set(rest, group);
    }
    for (const group of groups.values()) {
        if (Object.keys(group).length < 2)
            continue;
        const xDefault = config.defaultLocale ? group[config.defaultLocale] : undefined;
        const alternates = xDefault ? { ...group, 'x-default': xDefault } : group;
        for (const path of Object.values(group)) {
            const candidate = candidates.get(path);
            candidate.input.alternates ??= alternates;
        }
    }
}
/**
 * One full sync: collect every source, filter, verify, diff against the previous snapshot and
 * compute lastmod. Pure with respect to storage — the caller loads `previous` and saves the result.
 */
export async function runSync(ctx) {
    const { config, previous, log } = ctx;
    const started = Date.now();
    const now = ctx.now ?? new Date();
    const nowIso = now.toISOString();
    const baseUrl = cleanBase(config.baseUrl);
    const trailingSlash = !!config.trailingSlash;
    const doFetch = config.fetch ?? rawFetch;
    const verify = verifyOptions(config);
    const verifyOrigin = cleanBase(verify.origin || baseUrl);
    const prevEntries = previous?.entries ?? {};
    const prevBySource = new Map();
    for (const entry of Object.values(prevEntries)) {
        const list = prevBySource.get(entry.source) ?? [];
        list.push(entry);
        prevBySource.set(entry.source, list);
    }
    const names = new Set();
    for (const source of config.sources) {
        if (names.has(source.name))
            throw new Error(`Duplicate sitemap source name "${source.name}" — names must be unique`);
        names.add(source.name);
    }
    /* 1. Collect — every source in parallel, each isolated from the others' failures. */
    const loaded = await Promise.all(config.sources.map(async (source) => {
        try {
            const entries = await source.load({
                baseUrl,
                origin: verifyOrigin,
                trailingSlash,
                fetch: doFetch,
                log,
                previous: prevBySource.get(source.name) ?? [],
            });
            return { source, entries };
        }
        catch (error) {
            rethrowFrameworkError(error);
            return { source, error };
        }
    }));
    /** A previously stored URL is only worth keeping if today's config would still accept it. */
    const stillValid = (path) => normalizePath(path, baseUrl, trailingSlash) === path && (!config.include || matchesAny(path, config.include)) && !matchesAny(path, config.exclude);
    const candidates = new Map();
    /** Entries copied verbatim from the previous snapshot (failed source / held removal). */
    const carried = new Map();
    const failedSources = [];
    const heldSources = [];
    const heldRemovals = {};
    const mode = config.onSourceError ?? 'keep-previous';
    for (const result of loaded) {
        const { source } = result;
        const prevList = prevBySource.get(source.name) ?? [];
        if ('error' in result) {
            const message = errorMessage(result.error);
            if (mode === 'throw' || (mode === 'keep-previous' && prevList.length === 0)) {
                throw new Error(`Sitemap source "${source.name}" failed${mode === 'throw' ? '' : ' and there is no previous snapshot to fall back on'}: ${message}`);
            }
            if (mode === 'keep-previous')
                for (const entry of prevList)
                    if (!candidates.has(entry.path) && stillValid(entry.path))
                        carried.set(entry.path, entry);
            failedSources.push({ name: source.name, error: message, action: mode === 'skip' ? 'skipped' : 'kept-previous' });
            log.error(`source "${source.name}" failed (${message}) — ${mode === 'skip' ? 'skipped' : `kept its ${prevList.length} previous URLs`}`);
            continue;
        }
        for (const raw of result.entries) {
            let input = raw;
            if (config.transform) {
                const out = config.transform({ ...raw, source: source.name });
                if (!out)
                    continue;
                input = out;
            }
            const path = normalizePath(input.path, baseUrl, trailingSlash);
            if (!path)
                continue;
            if (config.include && !matchesAny(path, config.include))
                continue;
            if (matchesAny(path, config.exclude))
                continue;
            if (candidates.has(path))
                continue; // first source wins
            carried.delete(path);
            candidates.set(path, { path, source, input: { ...input, path } });
        }
        /* Removal guard: a source that suddenly "loses" most of its URLs is more likely broken than pruned. */
        const guard = config.removalGuard;
        if (guard !== false && prevList.length >= (guard?.minPrevious ?? 10)) {
            // URLs the current config rejects (new exclude rule, changed trailingSlash) go at once and do not count.
            const missing = prevList.filter((e) => !candidates.has(e.path) && stillValid(e.path));
            if (missing.length / prevList.length > (guard?.maxRatio ?? 0.5)) {
                const seen = (previous?.heldRemovals?.[source.name] ?? 0) + 1;
                if (seen < (guard?.confirmRuns ?? 2)) {
                    for (const entry of missing)
                        carried.set(entry.path, entry);
                    heldRemovals[source.name] = seen;
                    heldSources.push(source.name);
                    log.warn(`source "${source.name}" dropped ${missing.length}/${prevList.length} URLs at once — holding the removal until the next sync confirms it`);
                }
            }
        }
    }
    linkLocales(candidates, config);
    /* 2. Verify — fetch pages like a crawler would, within a time budget. */
    const verdicts = new Map();
    // Verifying against a placeholder domain would "prove" every page missing.
    const placeholder = !verify.origin && /(^|\.)(example\.(com|org|net)|your-domain\.com)$/i.test(new URL(baseUrl).hostname);
    if (placeholder)
        log.warn(`baseUrl is still the placeholder ${baseUrl} — set the real domain; page verification is off until then`);
    const wantsVerify = (c) => !placeholder && (c.input.verify ?? c.source.verify ?? verify.enabled);
    const queue = [...candidates.values()]
        .filter(wantsVerify)
        .filter((c) => {
        const checkedAt = prevEntries[c.path]?.checkedAt;
        return !checkedAt || !verify.recheckAfterMs || now.getTime() - Date.parse(checkedAt) >= verify.recheckAfterMs;
    })
        // never-checked first, then the ones we have not looked at for the longest time
        .sort((a, b) => (prevEntries[a.path]?.checkedAt ?? '').localeCompare(prevEntries[b.path]?.checkedAt ?? ''));
    if (queue.length) {
        const budget = verify.budgetMs ?? 20_000;
        const verifyStart = Date.now();
        let answered = 0;
        let networkFailures = 0;
        await pool(queue, verify.concurrency ?? 6, async (candidate) => {
            if (Date.now() - verifyStart > budget)
                return false;
            const verdict = await inspectPage(candidate.path, verifyOrigin, verify, doFetch);
            verdicts.set(candidate.path, verdict);
            if (verdict.kind !== 'unknown')
                answered++;
            else if (verdict.network && ++networkFailures >= 5 && answered === 0) {
                // Typical during `next build`: the site is not running yet. Not an error — verdicts carry over.
                if (networkFailures === 5)
                    log.warn(`verification skipped: ${verifyOrigin} is unreachable (${verdict.detail})`);
                return false;
            }
        });
        if (answered < queue.length)
            log.info(`verified ${answered}/${queue.length} URLs this run; the rest keep their previous verdict`);
    }
    /* 3. Diff + lastmod. */
    const firstSeenMode = !ctx.store.durable && !previous ? 'omit' : (config.firstSeen ?? 'now');
    const rule = (path) => config.rules?.find((r) => matches(path, r.match));
    const entries = {};
    for (const candidate of candidates.values()) {
        const { path, input, source } = candidate;
        const prev = prevEntries[path];
        const verdict = verdicts.get(path);
        const definite = verdict && verdict.kind !== 'unknown' ? verdict : undefined;
        let status = 'listed';
        let reason;
        if (definite?.kind === 'excluded')
            [status, reason] = ['excluded', definite.reason];
        else if (!definite && wantsVerify(candidate) && prev?.status === 'excluded')
            [status, reason] = ['excluded', prev.reason];
        const pageHash = definite?.kind === 'ok' ? (definite.pageHash ?? prev?.pageHash) : prev?.pageHash;
        const differs = (a, b) => a !== undefined && b !== undefined && a !== b;
        const changed = !!prev && (differs(input.hash, prev.hash) || differs(pageHash, prev.pageHash));
        const changedAt = changed ? nowIso : prev?.changedAt;
        const signals = [toDate(input.updatedAt), definite?.kind === 'ok' ? definite.lastModified : undefined, toDate(changedAt)]
            .filter((d) => !!d)
            .map((d) => Math.min(d.getTime(), now.getTime())); // a timestamp from the future is a clock/timezone bug
        const lastmod = signals.length ? new Date(Math.max(...signals)).toISOString() : (prev?.lastmod ?? (firstSeenMode === 'now' ? nowIso : undefined));
        const matched = rule(path);
        entries[path] = {
            path,
            source: source.name,
            status,
            reason,
            lastmod,
            firstSeen: prev?.firstSeen ?? nowIso,
            hash: input.hash ?? prev?.hash,
            pageHash,
            changedAt,
            checkedAt: definite ? nowIso : prev?.checkedAt,
            priority: input.priority ?? matched?.priority ?? source.priority ?? config.defaults?.priority,
            changefreq: input.changefreq ?? matched?.changefreq ?? source.changefreq ?? config.defaults?.changefreq,
            alternates: input.alternates,
            images: input.images?.filter(Boolean).length ? input.images.filter(Boolean) : undefined,
        };
    }
    for (const [path, entry] of carried)
        entries[path] ??= entry;
    /* 4. Report. */
    const isListed = (e) => e?.status === 'listed';
    const report = {
        syncedAt: nowIso,
        durationMs: Date.now() - started,
        total: 0,
        added: [],
        removed: [],
        modified: [],
        excluded: [],
        verified: [...verdicts.values()].filter((v) => v.kind !== 'unknown').length,
        failedSources,
        heldSources,
        store: ctx.store,
    };
    for (const entry of Object.values(entries)) {
        const prev = prevEntries[entry.path];
        if (!isListed(entry)) {
            report.excluded.push({ path: entry.path, reason: entry.reason ?? 'gone' });
            continue;
        }
        report.total++;
        if (!isListed(prev))
            report.added.push(entry.path);
        else if (prev.lastmod !== entry.lastmod)
            report.modified.push(entry.path);
    }
    for (const prev of Object.values(prevEntries))
        if (isListed(prev) && !isListed(entries[prev.path]))
            report.removed.push(prev.path);
    log.info(`sync: ${report.total} URLs (+${report.added.length} added, -${report.removed.length} removed, ~${report.modified.length} modified, ` +
        `${report.excluded.length} excluded) in ${report.durationMs} ms [store: ${ctx.store.kind}${ctx.store.durable ? '' : ', not durable'}]`);
    return { version: 1, syncedAt: nowIso, entries, heldRemovals: Object.keys(heldRemovals).length ? heldRemovals : undefined, report };
}
/** Snapshot → the list of URLs to publish (absolute, sorted, listed only). */
export function snapshotToUrls(snapshot, config) {
    const baseUrl = cleanBase(config.baseUrl);
    const abs = (p) => new URL(p, baseUrl + '/').href;
    return Object.values(snapshot.entries)
        .filter((e) => e.status === 'listed')
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map((e) => {
        const url = { url: abs(e.path) };
        if (e.lastmod)
            url.lastModified = config.lastmodFormat === 'date' ? e.lastmod.slice(0, 10) : e.lastmod;
        if (e.changefreq)
            url.changeFrequency = e.changefreq;
        if (e.priority !== undefined)
            url.priority = e.priority;
        if (e.alternates && Object.keys(e.alternates).length)
            url.alternates = { languages: Object.fromEntries(Object.entries(e.alternates).map(([lang, p]) => [lang, abs(p)])) };
        if (e.images?.length)
            url.images = e.images.map(abs);
        return url;
    });
}
