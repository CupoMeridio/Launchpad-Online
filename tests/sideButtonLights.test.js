/**
 * Lights on the buttons around the grid: on screen each position finds its own
 * button, and on the Launchpad a button that shows a state (the active page,
 * the arrows) gets that state back when a light played on it ends.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { launchpad } = installBrowserStubs();

let clock = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true, writable: true });

const { fader } = await import('../js/animationEngine.js');
const { stopAllLights, setButtonStatesShown } = await import('../js/lights.js');
const { setDeviceProfile, flushPhysicalColors, getLpColor } = await import('../js/physicalInterface.js');
const { createDeviceProfile } = await import('../js/midi-profiles/ProfileRegistry.js');
const { showActivePage } = await import('../js/interaction.js');
const { setWebColor, invalidatePadCache } = await import('../js/webInterface.js');

/** A Launchpad Mini (the bicolor model), recording the MIDI it receives. */
function connectLaunchpad() {
    const sent = [];
    const profile = createDeviceProfile('Launchpad Mini', { send: bytes => sent.push(...bytes) }, null);
    setDeviceProfile(profile);
    /** The last velocity sent to the LED at a position (undefined: none). */
    const lastSent = (x, y) => {
        const [status, number] = profile.buildColorMessage(x, y, 0);
        for (let i = sent.length - 3; i >= 0; i -= 3) {
            if (sent[i] === status && sent[i + 1] === number) return sent[i + 2];
        }
        return undefined;
    };
    return { lastSent };
}

/** Runs the fades up to `ms` later and sends what changed. */
function advance(ms) {
    clock += ms;
    fader.update(clock);
    flushPhysicalColors();
}

test('a light on a page button ends on the page colour, a light on a pad ends off', (t) => {
    t.after(() => { stopAllLights(); setDeviceProfile(null); });
    const { lastSent } = connectLaunchpad();
    const [orange, green, off] = [getLpColor('orange'), getLpColor('green'), getLpColor('off')];

    showActivePage(1);
    assert.equal(lastSent(8, 1), orange, 'the active page is orange');
    assert.equal(lastSent(8, 0), off);

    fader.add([8, 1], 'green', 300, 'instant');
    fader.add([8, 0], 'green', 300, 'instant');
    fader.add([2, 2], 'green', 300, 'instant');
    flushPhysicalColors();
    assert.equal(lastSent(8, 1), green, 'the light covers the page colour');

    advance(400);
    assert.equal(lastSent(8, 1), orange, 'and the page colour comes back');
    assert.equal(lastSent(8, 0), off, 'a page that is not active goes off');
    assert.equal(lastSent(2, 2), off, 'pads go off');
});

test('a page change while a light plays on its button shows once the light ends', (t) => {
    t.after(() => { stopAllLights(); setDeviceProfile(null); });
    const { lastSent } = connectLaunchpad();
    showActivePage(0);
    fader.add([8, 3], 'green', 300, 'instant');
    flushPhysicalColors();

    showActivePage(3);
    assert.equal(lastSent(8, 3), getLpColor('green'), 'the light keeps playing');
    assert.equal(lastSent(8, 0), getLpColor('off'), 'the previous page goes off at once');

    advance(400);
    assert.equal(lastSent(8, 3), getLpColor('orange'));
});

test('stop all turns the lights off and gives the buttons their state back', (t) => {
    t.after(() => setDeviceProfile(null));
    const { lastSent } = connectLaunchpad();
    showActivePage(2);
    for (const p of [[8, 2], [8, 5], [3, -1], [4, 4]]) fader.add(p, 'green', 5000, 'instant');
    flushPhysicalColors();

    stopAllLights();
    assert.equal(lastSent(8, 2), getLpColor('orange'), 'the active page');
    assert.equal(lastSent(8, 5), getLpColor('off'));
    assert.equal(lastSent(3, -1), getLpColor('off'), 'a top-row button');
    assert.equal(lastSent(4, 4), getLpColor('off'), 'a pad');
    assert.equal(fader.activeFades.size, 0);
});

test('hidden button states stay up to date and come back when shown, after any light on them', (t) => {
    t.after(() => { setButtonStatesShown(true); stopAllLights(); setDeviceProfile(null); });
    const { lastSent } = connectLaunchpad();
    const [orange, green, off] = [getLpColor('orange'), getLpColor('green'), getLpColor('off')];
    showActivePage(0);

    setButtonStatesShown(false); // e.g. the Studio draws a frame on the buttons
    flushPhysicalColors();
    assert.equal(lastSent(8, 0), off, 'the active page is not shown');
    assert.equal(launchpad.launchpad.classList.contains('button-states-hidden'), true, 'not on screen either');
    showActivePage(2);
    assert.equal(lastSent(8, 2), off, 'a page change is not shown while hidden');

    fader.add([8, 2], 'green', 300, 'instant');
    setButtonStatesShown(true);
    flushPhysicalColors();
    assert.equal(lastSent(8, 2), green, 'a light playing on the button is not covered');
    assert.equal(launchpad.launchpad.classList.contains('button-states-hidden'), false);
    advance(400);
    assert.equal(lastSent(8, 2), orange, 'the page changed while hidden shows once the light ends');
    assert.equal(lastSent(8, 0), off);
});

test('on screen a position lights its own button, never a pad', (t) => {
    t.after(() => {
        stopAllLights();
        invalidatePadCache();
    });
    invalidatePadCache();
    const ledColor = element => element.style['--led-color'];

    setWebColor('red', [8, 0], 'full');
    setWebColor('red', [2, -1], 'full');
    assert.ok(ledColor(launchpad.pageButtons[0]), 'the first page button is lit');
    assert.ok(ledColor(launchpad.topButtons[2]), 'the third top-row button is lit');
    assert.equal(ledColor(launchpad.pads[8]), undefined, 'not the first pad of the second row');
    assert.ok(launchpad.pads.every(pad => !ledColor(pad)), 'no pad is lit');

    // A position the model on screen has no button at (here a Pro bottom row) lights nothing.
    assert.doesNotThrow(() => setWebColor('red', [4, 8], 'full'));

    setWebColor('off', [8, 0]);
    assert.equal(ledColor(launchpad.pageButtons[0]), undefined);
});
