/**
 * Integration tests for js/midi.js with a mocked Web MIDI API and a real
 * legacy Launchpad profile: connection, routing of incoming messages to pads,
 * pages and modes, hardware layout sync and hot-unplug.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createRecordingSink } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();

// ---- Web MIDI mock: one Launchpad S (legacy) ------------------------------------
const sentToDevice = [];
const input = { id: 'in-1', name: 'Launchpad S', type: 'input', state: 'connected', onmidimessage: null };
const output = { id: 'out-1', name: 'Launchpad S', type: 'output', state: 'connected', send: (bytes) => sentToDevice.push([...bytes]) };
const midiAccess = {
    inputs: new Map([[input.id, input]]),
    outputs: new Map([[output.id, output]]),
    onstatechange: null
};
Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { requestMIDIAccess: async () => midiAccess }
});

const { setLogSink } = await import('../js/logger.js');
setLogSink(createRecordingSink());

const { initMidi } = await import('../js/midi.js');
const { initInteraction, resetPadStepCounters, setPadSource, setTopRowHandlers } = await import('../js/interaction.js');
const { commitProject, setCurrentPage, getCurrentPage } = await import('../js/projectState.js');
const { normalizeProjectData } = await import('../js/projectModel.js');
const { audioEngine } = await import('../js/audio.js');
const { getActiveDeviceProfile } = await import('../js/physicalInterface.js');
const { createDeviceProfile } = await import('../js/midi-profiles/ProfileRegistry.js');

// A two-page project whose pads all have a (fake) sample.
const pads = Array.from({ length: 64 }, (_, i) => [`s${i}.wav`]);
const runtime = normalizeProjectData({ id: 'midi', name: 'Midi', pages: [{ name: 'A', sounds: pads }, { name: 'B', sounds: pads }] });
runtime.pages.forEach((page, pageIndex) => page.forEach((steps, padIndex) => {
    steps[0].buffer = { pageIndex, padIndex, duration: 1 };
}));
commitProject(runtime);
setCurrentPage(0);
resetPadStepCounters();
initInteraction();

// Records what reaches the top-row functions (registered by app.js in the app).
const topRowPresses = [];
const leftColumnPresses = [];
// Each sync records how many messages the Launchpad had received at that moment.
const topRowSyncs = [];
setTopRowHandlers({
    press: index => topRowPresses.push(index),
    pressLeft: row => leftColumnPresses.push(row),
    sync: () => topRowSyncs.push(sentToDevice.length)
});

const played = [];
audioEngine.playBuffer = (buffer, key) => {
    played.push({ key, ...buffer });
    return buffer.duration;
};

const receive = (...bytes) => input.onmidimessage({ data: new Uint8Array(bytes) });
const notifications = () => (elements.get('notification-container')?.children || []).map(n => n.textContent);

await initMidi();

test('the Launchpad connects, gets a legacy profile and the X-Y layout only', () => {
    assert.equal(getActiveDeviceProfile()?.type, 'legacy');
    assert.equal(typeof input.onmidimessage, 'function', 'incoming messages are handled');
    assert.ok(notifications().includes('midi.status.connected'));
    // CC 0: 0 = reset (all LEDs off), 1 = X-Y layout, 2 = drum layout. The connection
    // clears the LEDs left from before, then selects the X-Y layout the app decodes.
    const layoutMessages = sentToDevice.filter(msg => msg[0] === 0xB0 && msg[1] === 0x00).map(msg => msg[2]);
    assert.equal(layoutMessages.at(-1), 0x01, 'the connection ends in the X-Y layout');
    assert.equal(layoutMessages.includes(0x02), false, 'never the drum layout, whose notes the app would misread');
    // The connection resets the device, re-renders the view only if the model changed, then
    // lights the page buttons: the top row must be lit after that, at the very end.
    const isPageLight = msg => msg[0] === 0x90 && msg[1] % 16 === 8; // scene buttons: x = 8
    const lastPageLight = sentToDevice.findLastIndex(isPageLight);
    assert.ok(lastPageLight >= 0, 'the page buttons were lit');
    assert.ok(topRowSyncs.some(sentBefore => sentBefore > lastPageLight),
        'the top row is lit again once the connection is complete (the reset cleared it)');
});

test('grid notes play and release the matching pad', () => {
    played.length = 0;
    const pad = elements.get('Launchpad').children[11]; // x=3, y=1

    receive(0x90, 1 * 16 + 3, 127);
    assert.deepEqual(played.map(p => p.key), ['project:0:11']);
    assert.equal(pad.classList.contains('pressed'), true);

    receive(0x90, 1 * 16 + 3, 0);
    assert.equal(pad.classList.contains('pressed'), false, 'velocity 0 releases the pad');
});

test('scene buttons change the page on press only', () => {
    receive(0x90, 1 * 16 + 8, 127);
    assert.equal(getCurrentPage(), 1);
    receive(0x90, 0 * 16 + 8, 0);
    assert.equal(getCurrentPage(), 1, 'releasing a scene button does nothing');

    played.length = 0;
    receive(0x90, 0, 127);
    assert.deepEqual(played.map(p => p.key), ['project:1:0'], 'pads now play the second page');
    receive(0x90, 0, 0);
});

test('top-row buttons forward their position on press only, and change no layout', () => {
    sentToDevice.length = 0;
    played.length = 0;
    topRowPresses.length = 0;
    const page = getCurrentPage();
    for (let cc = 104; cc <= 111; cc++) {
        receive(0xB0, cc, 127);
        receive(0xB0, cc, 0);
    }
    assert.deepEqual(topRowPresses, [0, 1, 2, 3, 4, 5, 6, 7], 'CC 104-111 are the buttons left to right');
    assert.equal(sentToDevice.some(msg => msg[0] === 0xB0 && msg[1] === 0x00), false, 'no reset, no layout change');
    assert.deepEqual(played, [], 'nothing plays');
    assert.equal(getCurrentPage(), page, 'the page is unchanged');
});

test('a pad source can take the buttons around the grid (e.g. painting a frame); pads still play', (t) => {
    const claimed = [];
    let claiming = true;
    setPadSource({ getPadPlayback: () => null, onSideButtonPress: (x, y) => { claimed.push([x, y]); return claiming; } });
    t.after(() => setPadSource(null));
    const page = getCurrentPage();
    topRowPresses.length = 0;

    receive(0x90, (1 - page) * 16 + 8, 127); // the other page button
    receive(0x90, (1 - page) * 16 + 8, 0);
    receive(0xB0, 104 + 2, 127);
    receive(0xB0, 104 + 2, 0);
    assert.deepEqual(claimed, [[8, 1 - page], [2, -1]], 'presses only, with their position');
    assert.equal(getCurrentPage(), page, 'the page does not change');
    assert.deepEqual(topRowPresses, [], 'the top-row function does not run');

    claiming = false; // not taken: the buttons do their own function
    receive(0xB0, 104 + 2, 127);
    assert.deepEqual(topRowPresses, [2]);
    claimed.length = 0;
    receive(0x90, 0, 127);
    receive(0x90, 0, 0);
    assert.deepEqual(claimed, [], 'grid pads are never offered');
});

test('left-column buttons (Pro MK3) forward their row on press only, and never play a pad', (t) => {
    // The connected Launchpad S has no left column: read the messages as a Pro MK3 would.
    const profile = getActiveDeviceProfile();
    const parse = profile.parseMessage;
    const proMk3 = createDeviceProfile('Launchpad Pro MK3', null, null);
    profile.parseMessage = msg => proMk3.parseMessage(msg);
    t.after(() => { profile.parseMessage = parse; });
    played.length = 0;
    leftColumnPresses.length = 0;
    receive(0xB0, 80, 127); receive(0xB0, 80, 0);
    receive(0xB0, 70, 127); receive(0xB0, 70, 0);
    assert.deepEqual(leftColumnPresses, [0, 1], 'Up then Down, once each');
    assert.deepEqual(played, [], 'x = -1 is not mistaken for a pad');
});

test('unplugging the Launchpad disconnects it and stops routing', () => {
    midiAccess.onstatechange({ port: { type: 'input', name: 'Launchpad S', state: 'disconnected' } });
    assert.ok(notifications().includes('midi.status.disconnected'));
    assert.equal(input.onmidimessage, null, 'the input handler is removed');
});

const plug = async (state) => {
    midiAccess.onstatechange({ port: { type: 'input', name: 'Launchpad S', state } });
    await new Promise(resolve => setTimeout(resolve, 0));
};

test('plugging the Launchpad back in lights the current page again, without changing it', async () => {
    await plug('disconnected');
    sentToDevice.length = 0;
    await plug('connected'); // same model: the view is not re-rendered, so only the connection lights them
    const page = getCurrentPage();
    const pageLights = sentToDevice.flatMap(msg => Array.from({ length: msg.length / 3 }, (_, i) => msg.slice(i * 3, i * 3 + 3)))
        .filter(([status, key]) => status === 0x90 && key % 16 === 8);
    assert.equal(pageLights.length, 8, 'the 8 page buttons');
    assert.ok(pageLights.find(([, key]) => key === page * 16 + 8)[2] > 0, 'the current page is lit');
    assert.equal(getCurrentPage(), page);
});

test('plugging the Launchpad in while the Studio Creator is open never changes its page', async (t) => {
    // The Creator handles the page buttons itself (onPageChange selects a draft page).
    const creatorPageChanges = [];
    setPadSource({ getPadPlayback: () => null, onPageChange: page => creatorPageChanges.push(page) });
    t.after(() => setPadSource(null));

    await plug('disconnected');
    await plug('connected');

    assert.equal(getActiveDeviceProfile()?.type, 'legacy', 'connected again');
    assert.deepEqual(creatorPageChanges, [], 'the connection did not select a page in the Creator');
});
