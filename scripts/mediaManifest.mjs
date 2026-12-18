/**
 * MEDIA MANIFEST (scripts/mediaManifest.mjs)
 *
 * Guards the service worker's media cache. Everything under projects/ and
 * assets/ except JSON (samples, videos, covers, icons) is served cache-first
 * from a cache whose name (MEDIA_CACHE in service-worker.js) never changes on
 * a deploy, and looked up ignoring the query string. So a media file changed
 * in place, under the same path, never reaches users who already downloaded
 * it: a changed file needs a new name, or a new MEDIA_CACHE (which makes every
 * user download all media again).
 *
 * scripts/media-manifest.json records a short content hash per media file and
 * the MEDIA_CACHE it was recorded under. `npm run catalog` keeps it up to date
 * (new and removed files) and refuses changed files; the tests check that it
 * matches the files on disk.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Folders served cache-first from the media cache (see service-worker.js). */
export const MEDIA_FOLDERS = ['projects', 'assets'];
export const MANIFEST_FILE = path.join('scripts', 'media-manifest.json');

/**
 * Same rule as the service worker: a path ending in .json is network-first
 * (always fresh), everything else there is media. Hidden files are not app content.
 */
function isMediaFile(name) {
    return !name.startsWith('.') && !name.endsWith('.json');
}

function walk(root, relativeDir, found) {
    const absolute = path.join(root, relativeDir);
    if (!fs.existsSync(absolute)) return;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
        const relative = path.join(relativeDir, entry.name);
        if (entry.isDirectory()) {
            if (!entry.name.startsWith('.')) walk(root, relative, found);
        } else if (entry.isFile() && isMediaFile(entry.name)) {
            found.push(relative.split(path.sep).join('/'));
        }
    }
}

/**
 * @param {string} root - Repository root.
 * @returns {string[]} Media paths relative to the root (forward slashes), sorted.
 */
export function listMediaFiles(root) {
    const found = [];
    MEDIA_FOLDERS.forEach(folder => walk(root, folder, found));
    return found.sort();
}

/** A short content hash (first 16 hex digits of SHA-256): enough to tell versions apart. */
export function hashFile(absolutePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex').slice(0, 16);
}

/** @returns {Record<string, string>} path -> content hash, for every media file. */
export function scanMedia(root) {
    return Object.fromEntries(listMediaFiles(root).map(file => [file, hashFile(path.join(root, file))]));
}

/**
 * @param {string} serviceWorkerSource
 * @returns {string} The MEDIA_CACHE name declared by the service worker.
 */
export function readMediaCacheName(serviceWorkerSource) {
    const match = /const MEDIA_CACHE = ['"]([^'"]+)['"]/.exec(serviceWorkerSource);
    if (!match) throw new Error('MEDIA_CACHE not found in service-worker.js');
    return match[1];
}

/**
 * @param {Record<string, string>} recorded
 * @param {Record<string, string>} current
 * @returns {{added: string[], removed: string[], changed: string[]}}
 */
export function compareMedia(recorded, current) {
    return {
        added: Object.keys(current).filter(file => !(file in recorded)),
        removed: Object.keys(recorded).filter(file => !(file in current)),
        changed: Object.keys(current).filter(file => file in recorded && recorded[file] !== current[file])
    };
}

export function readManifest(root) {
    const file = path.join(root, MANIFEST_FILE);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/**
 * Compares the media on disk with the manifest.
 * @param {string} root
 * @returns {{manifest: object|null, mediaCache: string, current: Record<string, string>,
 *   sameCache: boolean, added: string[], removed: string[], changed: string[]}}
 */
export function checkMedia(root) {
    const manifest = readManifest(root);
    const mediaCache = readMediaCacheName(fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8'));
    const current = scanMedia(root);
    const sameCache = manifest?.mediaCache === mediaCache;
    return { manifest, mediaCache, current, sameCache, ...compareMedia(manifest?.files ?? {}, current) };
}

/** Explains how to publish a changed media file so users actually get it. */
export function describeChangedMedia(changed, mediaCache) {
    return [
        `${changed.length} media file(s) changed but kept their path:`,
        ...changed.map(file => `  - ${file}`),
        `Users who already downloaded them would keep the old version (${mediaCache} never changes).`,
        'Give each changed file a new name (and update the project JSON), or bump MEDIA_CACHE in',
        'service-worker.js (every user then downloads all media again). If these files were never',
        'deployed, accept them with: npm run catalog -- --accept-media-changes'
    ].join('\n');
}

/**
 * Brings the manifest up to date: records new files, drops removed ones, and
 * refuses files changed in place unless the media cache name changed (every
 * user downloads all media again) or the change is accepted explicitly.
 * @param {string} root
 * @param {{acceptChanges?: boolean}} [options]
 * @returns {{written: boolean, added: string[], removed: string[], changed: string[], mediaCache: string}}
 */
export function updateMediaManifest(root, { acceptChanges = false } = {}) {
    const { manifest, mediaCache, current, sameCache, added, removed, changed } = checkMedia(root);
    if (manifest && sameCache && changed.length > 0 && !acceptChanges) {
        const error = new Error(describeChangedMedia(changed, mediaCache));
        error.changedMedia = changed;
        throw error;
    }
    const upToDate = manifest && sameCache && added.length === 0 && removed.length === 0 && changed.length === 0;
    if (!upToDate) {
        const content = { mediaCache, files: current };
        fs.writeFileSync(path.join(root, MANIFEST_FILE), `${JSON.stringify(content, null, 2)}\n`);
    }
    return { written: !upToDate, added, removed, changed, mediaCache };
}
