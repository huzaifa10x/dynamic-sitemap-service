import type { RoutesManifest } from './sources.js';
export interface ScanOptions {
    /** Project root. Default `process.cwd()`. */
    cwd?: string;
    /** App directory. Default: `app`, falling back to `src/app`. */
    appDir?: string;
    /** Default: read from `trailingSlash: true` in next.config.*, else false. */
    trailingSlash?: boolean;
    /** Manifest from the previous scan; unchanged routes keep their lastmod. */
    previous?: RoutesManifest | null;
    now?: Date;
}
/**
 * List the static routes of an App Router project (every `page.*` not under a dynamic segment),
 * with a fingerprint of the route's own files and a lastmod.
 *
 * lastmod is kept from the previous manifest while the fingerprint is unchanged. When it changes, the
 * date of the last git commit touching the route is used if the working tree is clean and the clone is
 * complete; otherwise "now". Commit the manifest and static pages get a lastmod that needs no runtime state.
 */
export declare function scanAppRoutes(options?: ScanOptions): RoutesManifest;
/**
 * Scan and write the manifest (only when something changed, to keep git diffs quiet). Returns it.
 * `.json` files get plain JSON; any other extension (default `sitemap.routes.mjs`) gets an ES module
 * with a default export, which imports the same way in Next (webpack + Turbopack), Node and TypeScript.
 */
export declare function writeRoutesManifest(file?: string, options?: ScanOptions): RoutesManifest;
