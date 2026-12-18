/**
 * Integration tests for project loading (js/project.js): fetch, validation,
 * asset loading, atomic commit, error reporting, serialization and timeout,
 * through the real modules with only the network and browser stubbed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createRecordingSink, createElement } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();

const { setLogSink } = await import('../js/logger.js');
setLogSink(createRecordingSink());

const { loadProject, loadProjectFromObject } = await import('../js/project.js');
const { getActiveProject, getCurrentPage, isProjectReady } = await import('../js/projectState.js');
const { audioEngine } = await import('../js/audio.js');
const { PROJECT_LOADING_TIMEOUT_MS } = await import('../js/constants.js');

// ---- Network stub --------------------------------------------------------------
const routes = new Map();
const jsonResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
});
globalThis.fetch = async (url) => {
    const route = routes.get(url);
    if (!route) return jsonResponse({}, 404);
    return route();
};

// Samples "decode" into fake buffers after a turn of the event loop (so a commit
// that did not wait for them would show); every request is recorded.
const sampleRequests = [];
audioEngine.loadSound = async (url) => {
    sampleRequests.push(url);
    await new Promise(resolve => setImmediate(resolve));
    return { url, duration: 1 };
};

const emptyPads = () => Array.from({ length: 64 }, () => []);
function projectJson(name, sounds = emptyPads()) {
    return { id: name.toLowerCase(), name, pages: [{ name: 'Main', sounds }] };
}

const notifications = () => (elements.get('notification-container')?.children || []).map(n => n.textContent);
const lastNotification = () => notifications().at(-1);

test('a project loads, commits atomically with its decoded samples, and becomes playable', async () => {
    const sounds = emptyPads();
    sounds[0] = ['kick.wav', 'snare.wav'];
    sounds[1] = ['kick.wav'];
    routes.set('projects/alpha/alpha.json', () => jsonResponse(projectJson('Alpha', sounds)));
    const button = createElement('button');

    await loadProject('projects/alpha/alpha.json', button);

    const active = getActiveProject();
    assert.equal(active.project.name, 'Alpha');
    assert.equal(isProjectReady(), true);
    assert.equal(getCurrentPage(), 0);
    assert.equal(button.classList.contains('selected'), true);
    assert.deepEqual(sampleRequests.sort(), ['projects/alpha/kick.wav', 'projects/alpha/snare.wav'], 'shared samples load once');
    assert.deepEqual(active.pages[0][0][0].buffer, { url: 'projects/alpha/kick.wav', duration: 1 }, 'samples are decoded before the commit');
    assert.equal(active.pages[0][0][0].buffer, active.pages[0][1][0].buffer, 'pads sharing a sample share its buffer');
    assert.equal(elements.get('audio-unlock-overlay').classList.contains('hidden'), true, 'loading overlay is hidden again');
});

for (const [kind, route, expectedMessage] of [
    ['http', () => jsonResponse({}, 404), 'project.error.http'],
    ['offline', () => jsonResponse({ error: 'offline' }, 503), 'error.offline'],
    ['json', () => jsonResponse('{ not json'), 'project.error.json'],
    ['validation', () => jsonResponse({ name: 'No id', pages: [] }), 'project.error.validation'],
    ['network', () => Promise.reject(new TypeError('Failed to fetch')), 'project.error.http']
]) {
    test(`a ${kind} failure keeps the previous project playable and tells the user why`, async () => {
        const previous = getActiveProject();
        assert.ok(previous, 'a project is already loaded');
        routes.set(`projects/broken-${kind}.json`, route);

        await loadProject(`projects/broken-${kind}.json`, createElement('button'));

        assert.equal(getActiveProject(), previous, 'nothing was committed');
        assert.equal(isProjectReady(), true, 'the previous project stays ready');
        assert.equal(lastNotification(), expectedMessage, 'a translated message (key, as no locale is loaded)');
    });
}

test('a second load requested while one is running is ignored', async () => {
    let release;
    routes.set('projects/slow.json', () => new Promise(resolve => {
        release = () => resolve(jsonResponse(projectJson('Slow')));
    }));
    routes.set('projects/other.json', () => jsonResponse(projectJson('Other')));

    const first = loadProject('projects/slow.json', null);
    const second = loadProject('projects/other.json', null);
    assert.equal(await second, false, 'the dropped request reports failure, not the other project\'s result');

    await new Promise(resolve => setImmediate(resolve));
    release();
    await first;
    assert.equal(getActiveProject().project.name, 'Slow');
});

test('an import requested while a project is loading is dropped and releases its blob URLs', async () => {
    let release;
    routes.set('projects/busy.json', () => new Promise(resolve => {
        release = () => resolve(jsonResponse(projectJson('Busy')));
    }));
    const revoked = [];
    URL.revokeObjectURL = url => revoked.push(url);

    const running = loadProject('projects/busy.json', null);
    const dropped = await loadProjectFromObject(projectJson('Dropped'), null, ['blob:dropped']);
    assert.equal(dropped, false);
    assert.deepEqual(revoked, ['blob:dropped'], 'nobody else will ever use them');

    await new Promise(resolve => setImmediate(resolve));
    release();
    await running;
    assert.equal(getActiveProject().project.name, 'Busy');
});

test('a stuck load times out, frees the loader, and its late result is discarded', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let releaseStuck;
    routes.set('projects/stuck.json', () => new Promise(resolve => {
        releaseStuck = () => resolve(jsonResponse(projectJson('Stuck')));
    }));
    routes.set('projects/next.json', () => jsonResponse(projectJson('Next')));
    const before = getActiveProject();

    const stuck = loadProject('projects/stuck.json', null);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(PROJECT_LOADING_TIMEOUT_MS);
    await stuck;

    assert.equal(getActiveProject(), before, 'the timed-out load committed nothing');
    assert.equal(lastNotification(), 'project.error.timeout');
    assert.equal(isProjectReady(), true);

    await loadProject('projects/next.json', null);
    assert.equal(getActiveProject().project.name, 'Next', 'the loader accepts new loads after a timeout');

    const launchpad = elements.get('Launchpad');
    launchpad.style.backgroundImage = 'url(next-skin.png)'; // the active project's look
    releaseStuck();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(getActiveProject().project.name, 'Next', 'the abandoned load never replaces the newer project');
    assert.equal(launchpad.style.backgroundImage, 'url(next-skin.png)', 'nor repaints its look (Stuck has no skin)');
});

test('a project imported from a zip object loads and owns its blob URLs', async () => {
    const sounds = emptyPads();
    sounds[0] = ['blob:imported-kick'];
    const revoked = [];
    URL.revokeObjectURL = url => revoked.push(url);

    const result = await loadProjectFromObject(projectJson('Imported', sounds), null, ['blob:imported-kick']);

    assert.equal(result, true);
    assert.equal(getActiveProject().project.name, 'Imported');
    assert.equal(getActiveProject().pages[0][0][0].soundUrl, 'blob:imported-kick');
    assert.equal(isProjectReady(), true);

    // Replacing it with a built-in project releases the imported blob URL.
    routes.set('projects/after-import.json', () => jsonResponse(projectJson('After')));
    await loadProject('projects/after-import.json', null);
    assert.deepEqual(revoked, ['blob:imported-kick']);
});

test('an invalid imported project is rejected and the previous project keeps playing', async () => {
    const before = getActiveProject();
    const revoked = [];
    URL.revokeObjectURL = url => revoked.push(url);

    const result = await loadProjectFromObject({ name: 'No id', pages: [] }, null, ['blob:bad']);

    assert.equal(result, false);
    assert.equal(getActiveProject(), before, 'nothing was committed');
    assert.equal(isProjectReady(), true);
    assert.deepEqual(revoked, ['blob:bad'], 'the failed project releases the URLs it created');
    assert.equal(lastNotification(), 'project.error.validation');
});
