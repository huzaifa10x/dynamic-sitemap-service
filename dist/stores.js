import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { rawFetch } from './utils.js';
const parse = (text) => {
    if (!text)
        return null;
    try {
        const data = JSON.parse(text);
        return data && data.version === 1 && data.entries ? data : null;
    }
    catch {
        return null; // a corrupt snapshot is treated as "no snapshot", never as a crash
    }
};
/** Process memory only. For tests, or as a last resort. */
export function memoryStore() {
    let current = null;
    return { kind: 'memory', durable: false, load: async () => current, save: async (s) => void (current = s) };
}
/**
 * JSON file on local disk — the right choice for PM2 / VPS / Hostinger Node.js.
 * Writes go to a temp file and are renamed into place, so a crash or a second PM2 worker
 * never leaves a half-written snapshot behind.
 */
export function fileStore(options = {}) {
    const dir = path.resolve(/*turbopackIgnore: true*/ options.dir ?? path.join(/*turbopackIgnore: true*/ process.cwd(), '.sitemap-state'));
    const file = path.join(/*turbopackIgnore: true*/ dir, options.file ?? 'snapshot.json');
    return {
        kind: `file:${file}`,
        durable: options.durable ?? true,
        async load() {
            try {
                return parse(await fs.readFile(file, 'utf8'));
            }
            catch {
                return null;
            }
        },
        async save(snapshot) {
            await fs.mkdir(dir, { recursive: true });
            const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
            await fs.writeFile(tmp, JSON.stringify(snapshot));
            await fs.rename(tmp, file);
        },
    };
}
/**
 * Upstash Redis / Vercel KV over their REST API — plain fetch, no SDK. The durable option for
 * Vercel and other serverless hosts (free tier is plenty: one small key, one read + one write per sync).
 * The snapshot is gzipped, so ~50 000 URLs stay well under the 1 MB request limit.
 */
export function upstashStore(options = {}) {
    const url = (options.url ?? process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL ?? '').replace(/\/$/, '');
    const token = options.token ?? process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN ?? '';
    const key = options.key ?? 'sitemap:snapshot';
    if (!url || !token)
        throw new Error('upstashStore: missing REST url/token (KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)');
    const command = async (args) => {
        const res = await rawFetch(url, {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify(args),
            signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok)
            throw new Error(`upstashStore: HTTP ${res.status}`);
        return (await res.json()).result;
    };
    return {
        kind: 'upstash',
        durable: true,
        async load() {
            const value = await command(['GET', key]);
            if (typeof value !== 'string')
                return null;
            try {
                return parse(gunzipSync(Buffer.from(value, 'base64')).toString('utf8'));
            }
            catch {
                return null;
            }
        },
        async save(snapshot) {
            await command(['SET', key, gzipSync(JSON.stringify(snapshot)).toString('base64')]);
        },
    };
}
/**
 * Keep the snapshot behind any URL that supports GET + PUT of a JSON document: one small endpoint on
 * your existing backend (Laravel, Express…), an S3/R2 presigned object, a blob store.
 */
export function httpStore(options) {
    return {
        kind: `http:${new URL(options.url).host}`,
        durable: true,
        async load() {
            const res = await rawFetch(options.url, { headers: options.headers, signal: AbortSignal.timeout(10_000) });
            if (res.status === 404)
                return null;
            if (!res.ok)
                throw new Error(`httpStore: HTTP ${res.status} loading snapshot`);
            return parse(await res.text());
        },
        async save(snapshot) {
            const res = await rawFetch(options.url, {
                method: options.method ?? 'PUT',
                headers: { 'content-type': 'application/json', ...options.headers },
                body: JSON.stringify(snapshot),
                signal: AbortSignal.timeout(15_000),
            });
            if (!res.ok)
                throw new Error(`httpStore: HTTP ${res.status} saving snapshot`);
        },
    };
}
export const isServerless = () => !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY || process.env.FUNCTIONS_WORKER_RUNTIME);
/**
 * Pick a store from the environment, so the same config file works on every host:
 *  1. `SITEMAP_STATE_DIR` set            → file store in that directory
 *  2. Upstash / Vercel KV env vars set   → upstash store
 *  3. serverless host                    → file store in the OS temp dir (NOT durable — see README)
 *  4. anything else (PM2, Hostinger…)    → file store in `<cwd>/.sitemap-state`
 */
export function autoStore(options = {}) {
    if (process.env.SITEMAP_STATE_DIR)
        return fileStore({ dir: process.env.SITEMAP_STATE_DIR });
    if ((process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) || (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN))
        return upstashStore({ key: options.key });
    if (isServerless())
        return fileStore({ dir: path.join(os.tmpdir(), 'sitemap-state'), durable: false });
    return fileStore();
}
