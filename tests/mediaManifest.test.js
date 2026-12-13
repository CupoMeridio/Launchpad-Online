/**
 * Media files are served cache-first from a cache that survives deploys, so a
 * published media file must never change under the same path: users who
 * already downloaded it would keep the old version (see scripts/mediaManifest.mjs).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkMedia, describeChangedMedia, readManifest, updateMediaManifest } from '../scripts/mediaManifest.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('published media files keep their content (scripts/media-manifest.json is up to date)', () => {
    const { manifest, mediaCache, sameCache, added, removed, changed } = checkMedia(workspaceRoot);
    assert.ok(manifest, 'scripts/media-manifest.json is missing: run npm run catalog');
    assert.ok(sameCache, `MEDIA_CACHE is now ${mediaCache} but the manifest was recorded for ${manifest.mediaCache}: run npm run catalog`);
    assert.deepEqual(changed, [], describeChangedMedia(changed, mediaCache));
    assert.deepEqual({ added, removed }, { added: [], removed: [] }, 'media files were added or removed: run npm run catalog');
});

/** A throwaway repository with a service worker and a few files. */
function createSandbox(t, mediaCache = 'launchpad-media-v1') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-manifest-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const write = (file, content) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), content);
    };
    const setCache = name => write('service-worker.js', `const MEDIA_CACHE = '${name}';\n`);
    setCache(mediaCache);
    write('projects/Song/samples/a.wav', 'kick');
    write('projects/Song/Song.json', '{"pages": []}');
    write('projects/Song/.DS_Store', 'junk');
    write('assets/videos/loop.mp4', 'video');
    fs.mkdirSync(path.join(root, 'scripts'));
    return { root, write, setCache, remove: file => fs.rmSync(path.join(root, file)) };
}

test('the manifest records media only: no JSON (always fetched fresh), no hidden files', (t) => {
    const { root } = createSandbox(t);
    const result = updateMediaManifest(root);
    assert.equal(result.written, true);
    const manifest = readManifest(root);
    assert.equal(manifest.mediaCache, 'launchpad-media-v1');
    assert.deepEqual(Object.keys(manifest.files), ['assets/videos/loop.mp4', 'projects/Song/samples/a.wav']);
    assert.equal(updateMediaManifest(root).written, false, 'nothing to write the second time');
});

test('new and removed files are simply recorded', (t) => {
    const { root, write, remove } = createSandbox(t);
    updateMediaManifest(root);
    write('projects/Song/samples/b.wav', 'snare');
    remove('assets/videos/loop.mp4');
    const result = updateMediaManifest(root);
    assert.deepEqual([result.added, result.removed], [['projects/Song/samples/b.wav'], ['assets/videos/loop.mp4']]);
    assert.deepEqual(Object.keys(readManifest(root).files), ['projects/Song/samples/a.wav', 'projects/Song/samples/b.wav']);
});

test('a file changed in place is refused, and the manifest is left as it was', (t) => {
    const { root, write } = createSandbox(t);
    updateMediaManifest(root);
    const before = readManifest(root);
    write('projects/Song/samples/a.wav', 'kick, re-cut');

    assert.throws(() => updateMediaManifest(root), error => {
        assert.deepEqual(error.changedMedia, ['projects/Song/samples/a.wav']);
        assert.match(error.message, /new name/);
        assert.match(error.message, /MEDIA_CACHE/);
        return true;
    });
    assert.deepEqual(readManifest(root), before);
    assert.deepEqual(checkMedia(root).changed, ['projects/Song/samples/a.wav'], 'the repository check sees it too');
});

test('a changed file is accepted explicitly, or with a new media cache', (t) => {
    const { root, write, setCache } = createSandbox(t);
    updateMediaManifest(root);

    write('projects/Song/samples/a.wav', 'kick v2');
    assert.deepEqual(updateMediaManifest(root, { acceptChanges: true }).changed, ['projects/Song/samples/a.wav']);
    assert.deepEqual(checkMedia(root).changed, []);

    write('projects/Song/samples/a.wav', 'kick v3');
    setCache('launchpad-media-v2'); // every user downloads all media again
    const result = updateMediaManifest(root);
    assert.equal(result.mediaCache, 'launchpad-media-v2');
    assert.equal(readManifest(root).mediaCache, 'launchpad-media-v2');
    assert.deepEqual(checkMedia(root).changed, []);
});
