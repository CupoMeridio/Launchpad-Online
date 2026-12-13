/**
 * Tests for the service worker's fetch strategies:
 * - navigations: network-first, cached App Shell when offline;
 * - project JSON: network-first, cache fallback, 503 {"error":"offline"} if neither;
 * - media under /projects/ and /assets/: cache-first, query string ignored, 206 not cached;
 * - everything else: cache-first App Shell.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const ORIGIN = 'https://example.test';
const SCOPE = `${ORIGIN}/launchpad/`;

// ---- Cache Storage stub --------------------------------------------------------
const store = new Map(); // cacheName -> Map(url -> Response)
const keyOf = (request) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
const withoutSearch = (href) => href.split('?')[0];

function openCache(name) {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    return {
        addAll: async () => {},
        put: async (request, response) => { entries.set(keyOf(request), response); },
        match: async (request, { ignoreSearch = false } = {}) => {
            const key = keyOf(request);
            for (const [url, response] of entries) {
                // Like the real Cache API, every match yields a fresh, readable Response.
                if (url === key || (ignoreSearch && withoutSearch(url) === withoutSearch(key))) return response.clone();
            }
            return undefined;
        }
    };
}

globalThis.caches = {
    // Opening a cache is real I/O: it settles after the current task, by which
    // time the response handed to respondWith() has been read by the page.
    open: (name) => new Promise(resolve => setTimeout(() => resolve(openCache(name)), 0)),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (request, options) => {
        for (const name of store.keys()) {
            const hit = await openCache(name).match(request, options);
            if (hit) return hit;
        }
        return undefined;
    }
};

// ---- Network stub -----------------------------------------------------------------
let network = async () => { throw new TypeError('offline'); };
const networkCalls = [];
globalThis.fetch = async (request) => {
    networkCalls.push(keyOf(request));
    return network(request);
};

// ---- Worker -----------------------------------------------------------------------
const handlers = {};
globalThis.self = {
    location: { href: `${SCOPE}service-worker.js`, origin: ORIGIN },
    registration: { scope: SCOPE },
    addEventListener: (type, handler) => { handlers[type] = handler; },
    skipWaiting() {},
    clients: { claim: async () => {} }
};
await import('../service-worker.js');

/**
 * Dispatches a fetch event and resolves with the response and its background work.
 * Like a browser, the page reads the response given to respondWith() right away:
 * the worker can no longer clone it afterwards, so a cache write must copy it first.
 */
async function dispatchFetch(url, { mode = 'cors', headers = {} } = {}) {
    let response = null;
    const background = [];
    handlers.fetch({
        request: { url: new URL(url, ORIGIN).href, mode, headers: new Headers(headers) },
        respondWith: (promise) => { response = promise; },
        waitUntil: (promise) => background.push(promise)
    });
    const resolved = await response;
    const body = await resolved.arrayBuffer(); // the page consumes the body
    const settled = await Promise.allSettled(background);
    const failed = settled.find(result => result.status === 'rejected');
    if (failed) throw failed.reason; // e.g. a cache write that cloned a consumed response
    return new Response(body, { status: resolved.status, statusText: resolved.statusText, headers: resolved.headers });
}

const online = (body, init = {}) => async () => new Response(body, { status: 200, ...init });
const offline = async () => { throw new TypeError('Failed to fetch'); };

test.beforeEach(() => {
    store.clear();
    networkCalls.length = 0;
});

test('navigations go to the network first and keep the App Shell for offline use', async () => {
    network = online('<html>fresh</html>');
    const fresh = await dispatchFetch(SCOPE, { mode: 'navigate' });
    assert.equal(await fresh.text(), '<html>fresh</html>');

    network = offline;
    const cached = await dispatchFetch(`${SCOPE}some/deep/link`, { mode: 'navigate' });
    assert.equal(await cached.text(), '<html>fresh</html>', 'offline navigation serves the cached index.html');
});

test('project JSON is network-first and falls back to the cached copy', async () => {
    const url = `${SCOPE}projects/demo/demo.json`;
    network = online('{"v":1}');
    assert.equal(await (await dispatchFetch(url)).text(), '{"v":1}');

    network = online('{"v":2}');
    assert.equal(await (await dispatchFetch(url)).text(), '{"v":2}', 'online always gets the latest version');

    network = offline;
    assert.equal(await (await dispatchFetch(url)).text(), '{"v":2}', 'offline gets the last cached version');

    network = async () => new Response('missing', { status: 404 });
    assert.equal(await (await dispatchFetch(url)).text(), '{"v":2}', 'HTTP errors also fall back to the cache');
});

test('uncached project JSON while offline yields the 503 "offline" contract the app understands', async () => {
    network = offline;
    const response = await dispatchFetch(`${SCOPE}projects/never-seen.json`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'offline' });
});

test('media is cache-first, ignores cache-busting queries and never caches partial content', async () => {
    const sample = `${SCOPE}projects/demo/samples/kick.wav`;
    network = online('wav-bytes');
    await dispatchFetch(`${sample}?t=1`);
    assert.equal(networkCalls.length, 1);

    network = offline;
    const cached = await dispatchFetch(`${sample}?t=2`);
    assert.equal(await cached.text(), 'wav-bytes', 'served from cache despite a different query');

    const video = `${SCOPE}assets/videos/Neon Tunnel.webm`;
    network = async () => new Response('part', { status: 206 });
    await dispatchFetch(video);
    network = offline;
    await assert.rejects(dispatchFetch(video), /Failed to fetch/, 'a 206 response was not cached');
});

test('a Range request for cached media gets a real 206 slice', async () => {
    const video = `${SCOPE}assets/videos/Neon Tunnel.webm`;
    network = online('0123456789');
    await dispatchFetch(video);

    network = offline;
    const response = await dispatchFetch(video, { headers: { range: 'bytes=4-6' } });
    assert.equal(response.status, 206, 'a request for part of a file gets that part (206), not the full 200 body');
    assert.equal(await response.text(), '456');
    assert.equal(response.headers.get('Content-Range'), 'bytes 4-6/10');
});

/**
 * A static server that honours Range like GitHub Pages: a ranged request gets a
 * 206 slice, a plain one the whole file. Records whether each call was ranged.
 */
function rangeServer(content, calls) {
    return async (request) => {
        const range = typeof request === 'string' ? null : request.headers?.get('range');
        calls.push(range || 'full');
        if (!range) return new Response(content, { status: 200 });
        const [, start] = /^bytes=(\d+)-/.exec(range);
        return new Response(content.slice(Number(start)), {
            status: 206,
            headers: { 'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}` }
        });
    };
}

test('a video played online (Range requests only, like <video>) is cached whole for offline use', async () => {
    const video = `${SCOPE}assets/videos/Neon Tunnel.webm`;
    const calls = [];
    network = rangeServer('0123456789', calls);

    // First play: streamed from the network as before, so it starts at once...
    const first = await dispatchFetch(`${video}?t=1`, { headers: { range: 'bytes=0-' } });
    assert.equal(first.status, 206);
    assert.equal(await first.text(), '0123456789');
    // ...while the whole file is downloaded once, in the background, into the media cache.
    assert.deepEqual(calls, ['bytes=0-', 'full']);
    assert.equal(await (await globalThis.caches.match(video, { ignoreSearch: true })).text(), '0123456789');
    assert.equal(store.get('launchpad-media-v1')?.size, 1);

    // Offline, with a new cache-busting query: slices come from the cached copy.
    network = offline;
    const later = await dispatchFetch(`${video}?t=2`, { headers: { range: 'bytes=3-5' } });
    assert.equal(later.status, 206);
    assert.equal(await later.text(), '345');
});

test('concurrent Range requests for one uncached video download it only once', async () => {
    const video = `${SCOPE}assets/videos/Sci-fi Drift.mp4`;
    const calls = [];
    network = rangeServer('abcdefghij', calls);
    await Promise.all([
        dispatchFetch(video, { headers: { range: 'bytes=0-' } }),
        dispatchFetch(video, { headers: { range: 'bytes=5-' } })
    ]);
    assert.equal(calls.filter(call => call === 'full').length, 1, 'one background download for both requests');
    assert.equal(store.get('launchpad-media-v1')?.size, 1);
});

test('a video from another site is streamed but never copied into the media cache', async () => {
    const calls = [];
    network = rangeServer('remote video', calls);
    const response = await dispatchFetch('https://cdn.example.org/assets/videos/remote.mp4', { headers: { range: 'bytes=0-' } });
    assert.equal(response.status, 206);
    assert.deepEqual(calls, ['bytes=0-'], 'no background download of a foreign file');
    assert.equal(store.has('launchpad-media-v1'), false);
});

test('a failed background download caches nothing and does not break playback', async () => {
    const video = `${SCOPE}assets/videos/Disco Globes.mp4`;
    network = async (request) => (typeof request === 'string'
        ? new Response('gone', { status: 404 })
        : new Response('0123', { status: 206, headers: { 'Content-Range': 'bytes 0-3/4' } }));
    const response = await dispatchFetch(video, { headers: { range: 'bytes=0-' } });
    assert.equal(response.status, 206);
    assert.equal(await globalThis.caches.match(video, { ignoreSearch: true }), undefined);
});

test('runtime media uses the stable media cache, the shell uses the versioned one', async () => {
    network = online('wav');
    await dispatchFetch(`${SCOPE}projects/demo/kick.wav`);

    assert.equal(store.get('launchpad-media-v1')?.size, 1, 'media is stored outside the versioned shell cache');

    network = online('js');
    await dispatchFetch(`${SCOPE}js/app.js`);
    const shellCaches = [...store.keys()].filter(name => name.startsWith('launchpad-shell-'));
    assert.equal(shellCaches.length, 1);
    assert.equal(store.get(shellCaches[0]).has(`${SCOPE}js/app.js`), true);
    assert.equal(store.get('launchpad-media-v1').has(`${SCOPE}js/app.js`), false);
});

test('activation removes the superseded shell and media caches, and leaves other apps alone', async () => {
    // The current caches: the shell from installing, the media one from a runtime download.
    await new Promise((resolve, reject) => handlers.install({ waitUntil: promise => promise.then(resolve, reject) }));
    network = online('wav');
    await dispatchFetch(`${SCOPE}projects/demo/kick.wav`);
    const current = [...store.keys()];
    assert.ok(current.some(name => name.startsWith('launchpad-shell-')) && current.some(name => name.startsWith('launchpad-media-')));

    // Left behind by older versions of the worker, plus another app's cache on the same origin.
    const stale = ['launchpad-pwa-cache-2026-11-28-1950', 'launchpad-shell-2000-01-01-0000', 'launchpad-media-v0'];
    [...stale, 'another-pwa-cache'].forEach(name => store.set(name, new Map()));

    await new Promise((resolve, reject) => handlers.activate({ waitUntil: promise => promise.then(resolve, reject) }));
    assert.deepEqual([...store.keys()].sort(), [...current, 'another-pwa-cache'].sort(),
        'only the current shell and media caches of this app remain (an old media cache is hundreds of MB)');
});

test('other resources are served from the App Shell cache before the network', async () => {
    const script = `${SCOPE}js/app.js`;
    network = online('console.log(1)');
    await dispatchFetch(script);
    network = online('console.log(2)');
    const response = await dispatchFetch(script);
    assert.equal(await response.text(), 'console.log(1)', 'cached copy wins');
    assert.equal(networkCalls.length, 1);
});
