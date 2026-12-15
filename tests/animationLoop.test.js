/**
 * The light animation loop (js/lights.js): it runs from start-up, never twice
 * at once, and pauses / resumes (hidden tab, project loading).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs();
/** Frames requested and not yet run or cancelled, by id. */
const pending = new Map();
let nextId = 0;
globalThis.requestAnimationFrame = (callback) => { pending.set(++nextId, callback); return nextId; };
globalThis.cancelAnimationFrame = (id) => pending.delete(id);

/** Runs the frames requested so far, like the browser at the next repaint. */
function nextFrame() {
    const frames = [...pending.values()];
    pending.clear();
    frames.forEach(callback => callback(performance.now()));
}

const { startAnimationLoop, stopAnimationLoop } = await import('../js/lights.js');
const { activeAnimations } = await import('../js/animationEngine.js');

test('the loop runs from start-up, one frame at a time', () => {
    assert.equal(pending.size, 1);
    nextFrame();
    assert.equal(pending.size, 1, 'each frame asks for the next one');
});

test('starting a running loop does not start a second one', () => {
    startAnimationLoop();
    assert.equal(pending.size, 1);
});

test('a stopped loop stays stopped until it is started again', () => {
    stopAnimationLoop();
    assert.equal(pending.size, 0);
    stopAnimationLoop(); // harmless when already stopped
    nextFrame();
    assert.equal(pending.size, 0);

    startAnimationLoop();
    assert.equal(pending.size, 1);
    startAnimationLoop();
    assert.equal(pending.size, 1);
});

test('each frame updates the running animations and drops the finished ones', () => {
    startAnimationLoop();
    let framesLeft = 2;
    const finishing = { update: () => --framesLeft === 0 };
    const endless = { updates: 0, update() { this.updates++; return false; } };
    activeAnimations.add(finishing);
    activeAnimations.add(endless);

    nextFrame();
    assert.ok(activeAnimations.has(finishing), 'one frame left');
    nextFrame();
    assert.equal(activeAnimations.has(finishing), false, 'finished: dropped');
    assert.ok(activeAnimations.has(endless));
    assert.equal(endless.updates, 2);
    activeAnimations.clear();
});
