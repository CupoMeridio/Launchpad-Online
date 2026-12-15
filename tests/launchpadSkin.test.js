/**
 * Behaviour of the Launchpad skin (launchpadAppearance.setLaunchpadBackground):
 * how references resolve to URLs, when blob URLs are revoked, and what the
 * Launchpad shows after loading or failing.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createRecordingSink } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();
const launchpad = elements.get('Launchpad');

// Images "load" unless their URL contains "broken".
globalThis.Image = class {
    set src(value) {
        this._src = value;
        queueMicrotask(() => (value.includes('broken') ? this.onerror?.() : this.onload?.()));
    }
    get src() { return this._src; }
};

const revoked = [];
let blobCounter = 0;
globalThis.URL.createObjectURL = () => `blob:skin-${++blobCounter}`;
globalThis.URL.revokeObjectURL = (url) => revoked.push(url);

const { setLogSink } = await import('../js/logger.js');
const logSink = createRecordingSink();
setLogSink(logSink);
const { setLaunchpadBackground } = await import('../js/launchpadAppearance.js');

const backgroundUrl = () => launchpad.style.backgroundImage?.match(/^url\('([^?']+)/)?.[1] ?? launchpad.style.backgroundImage;

test('a catalog skin name resolves to the bundled covers folder', async () => {
    await setLaunchpadBackground('black_bg_blue_squares_tl.png');
    assert.equal(backgroundUrl(), 'assets/images/launchpad covers/black_bg_blue_squares_tl.png');
});

test('paths are used as they are, so the browser can reuse its cached copy', async () => {
    await setLaunchpadBackground('projects/demo/cover.png');
    assert.equal(launchpad.style.backgroundImage, "url('projects/demo/cover.png')");
});

test('uploaded files use a blob URL that is revoked when replaced or removed', async () => {
    revoked.length = 0;
    await setLaunchpadBackground({ name: 'mine.png' });
    const firstBlob = backgroundUrl();
    assert.match(firstBlob, /^blob:/);

    await setLaunchpadBackground({ name: 'other.png' });
    assert.deepEqual(revoked, [firstBlob], 'the replaced blob is released');

    const secondBlob = backgroundUrl();
    await setLaunchpadBackground(null);
    assert.equal(launchpad.style.backgroundImage, 'none');
    assert.deepEqual(revoked, [firstBlob, secondBlob], 'removing the skin releases its blob');
});

test('a skin that fails to load clears the Launchpad and is reported', async () => {
    logSink.entries.length = 0;
    await setLaunchpadBackground('projects/demo/broken.png');
    assert.equal(launchpad.style.backgroundImage, 'none');
    assert.ok(logSink.entries.some(([level, message]) => level === 'error' && /Error loading skin/.test(message)));
});

// An imported project's assets arrive as blob URL strings owned by the project
// loader: replacing them (e.g. with a Studio draft's) must not revoke them, or
// restoring the project's appearance afterwards would show nothing.
test('a blob URL received as a string is never revoked here', async () => {
    revoked.length = 0;
    await setLaunchpadBackground('blob:project-skin');
    await setLaunchpadBackground({ name: 'draft.png' });
    await setLaunchpadBackground('blob:project-skin');
    await setLaunchpadBackground(null);
    assert.equal(revoked.includes('blob:project-skin'), false);
    assert.equal(revoked.length, 1, 'only the uploaded file\'s own blob is released');
});

test('the top-right icon revokes only the blob URLs it created', async () => {
    const { setTopRightIconFile, resetTopRightIcon } = await import('../js/launchpadAppearance.js');
    revoked.length = 0;
    setTopRightIconFile('blob:project-icon', false);
    setTopRightIconFile({ name: 'draft.png', type: 'image/png' });
    const draftIcon = `blob:skin-${blobCounter}`;
    setTopRightIconFile(draftIcon, false); // re-applied after a Launchpad model switch
    assert.deepEqual(revoked, [], 're-applying its own icon keeps the URL alive');
    setTopRightIconFile('blob:project-icon', false);
    assert.deepEqual(revoked, [draftIcon]);
    setTopRightIconFile({ name: 'other.png', type: 'image/png' });
    await resetTopRightIcon();
    assert.equal(revoked.includes('blob:project-icon'), false);
    assert.deepEqual(revoked, [draftIcon, `blob:skin-${blobCounter}`]);
});

test('the background revokes only the blob URLs it created', async () => {
    globalThis.CSS ??= { escape: value => value };
    const { setBackgroundMedia } = await import('../js/background.js');
    revoked.length = 0;
    setBackgroundMedia('blob:project-background');
    setBackgroundMedia({ name: 'draft.mp4', type: 'video/mp4' });
    const draftBackground = `blob:skin-${blobCounter}`;
    setBackgroundMedia('blob:project-background');
    assert.deepEqual(revoked, [draftBackground]);
    setBackgroundMedia(null);
    assert.deepEqual(revoked, [draftBackground], 'the project\'s URL stays alive');
});
