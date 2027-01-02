/**
 * Telling image and video backgrounds/icons apart (constants.getMediaKind), and
 * the element the background and the top-right icon build from it. Files read
 * from a .zip have no MIME type, and an imported project's assets arrive as
 * blob URLs, which have no extension: both must still be recognised.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();
globalThis.CSS ??= { escape: value => value };
globalThis.URL.createObjectURL = () => 'blob:created';
globalThis.URL.revokeObjectURL = () => {};

const { getMediaKind, getMediaFileName } = await import('../js/constants.js');
const { setBackgroundMedia, setVideoBackgroundsAllowed } = await import('../js/background.js');
const { setTopRightIconFile } = await import('../js/launchpadAppearance.js');

test('the MIME type decides first, then the file name or path', () => {
    assert.equal(getMediaKind({ name: 'clip.png', type: 'video/mp4' }), 'video');
    assert.equal(getMediaKind({ name: 'bg.png', type: '' }), 'image', 'files read from a .zip have no type');
    assert.equal(getMediaKind({ name: 'icon.mp4', type: '' }), 'video');
    assert.equal(getMediaKind('assets/videos/Neon Tunnel.webm?t=1'), 'video');
    assert.equal(getMediaKind('projects/demo/cover.JPG'), 'image');
    assert.equal(getMediaKind('data:image/png;base64,AAAA'), 'image');
    assert.equal(getMediaKind('projects/demo/icon'), null, 'unknown');
    assert.equal(getMediaKind(null), null);
});

test('a blob URL is recognised by the file name in its fragment', () => {
    assert.equal(getMediaFileName('blob:http://x/1234#background.png'), 'background.png');
    assert.equal(getMediaFileName('blob:http://x/1234#my%20icon.mp4'), 'my icon.mp4');
    assert.equal(getMediaKind('blob:http://x/1234#background.png'), 'image');
    assert.equal(getMediaKind('blob:http://x/1234#icon.mp4'), 'video');
    assert.equal(getMediaKind('blob:http://x/1234'), null, 'no name, no guess');
});

const lastBackground = () => globalThis.document.body.children.at(-1);
const iconElement = () => elements.get('image-container').children.at(-1);

test('the background builds an image or a video element from the media kind', () => {
    setBackgroundMedia('blob:http://x/1#background.png');
    assert.equal(lastBackground().tagName, 'IMG');
    setBackgroundMedia({ name: 'background.png', type: '' });
    assert.equal(lastBackground().tagName, 'IMG', 'a typeless file is told by its name');
    setBackgroundMedia('blob:http://x/2#background.mp4');
    assert.equal(lastBackground().tagName, 'VIDEO');
    setBackgroundMedia('blob:http://x/3');
    assert.equal(lastBackground().tagName, 'VIDEO', 'unknown media is played as a video, as before');
    setBackgroundMedia(null);
});

test('the top-right icon builds a video or an image element from the media kind', () => {
    setTopRightIconFile('blob:http://x/4#icon.mp4');
    assert.equal(iconElement().tagName, 'VIDEO');
    setTopRightIconFile({ name: 'icon.webm', type: '' });
    assert.equal(iconElement().tagName, 'VIDEO', 'a typeless file is told by its name');
    setTopRightIconFile('blob:http://x/5#icon.png');
    assert.equal(iconElement().tagName, 'IMG');
    setTopRightIconFile('blob:http://x/6#icon.mp4', false);
    assert.equal(iconElement().tagName, 'IMG', 'an explicit kind wins');
});

test('the background loads catalog media by its plain path, so the browser can reuse its cached copy', () => {
    setBackgroundMedia('Neon Tunnel.webm');
    assert.equal(lastBackground().src, 'assets/videos/Neon Tunnel.webm');
    setBackgroundMedia('projects/demo/background.png');
    assert.equal(lastBackground().src, 'projects/demo/background.png');
    setBackgroundMedia(null);
});

test('a background video turned off in Options is not loaded, and comes back when turned on', () => {
    const count = () => globalThis.document.body.children.length;
    setBackgroundMedia(null);
    setVideoBackgroundsAllowed(false);
    const before = count();
    setBackgroundMedia('Neon Tunnel.webm');
    assert.equal(count(), before, 'no element, so no download');
    setBackgroundMedia('projects/demo/background.png');
    assert.equal(lastBackground().tagName, 'IMG', 'images stay');
    setBackgroundMedia('Neon Tunnel.webm');
    setVideoBackgroundsAllowed(true);
    assert.equal(lastBackground().src, 'assets/videos/Neon Tunnel.webm');
    setBackgroundMedia(null);
});
