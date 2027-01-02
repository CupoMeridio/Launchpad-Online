/**
 * Integration tests for js/interaction.js: pad presses, paging, modes and
 * physical button lights, driven through real modules (project state, audio
 * engine, lights, web/physical interfaces) with only the browser stubbed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createElement, createRecordingSink } from './helpers/browserStubs.js';

const { launchpad } = installBrowserStubs();

const { setLogSink } = await import('../js/logger.js');
const logSink = createRecordingSink();
setLogSink(logSink);

const interaction = await import('../js/interaction.js');
const { commitProject, getActiveProject, setCurrentPage, getCurrentPage, resetProjectState, beginLoadingProject } = await import('../js/projectState.js');
const { normalizeProjectData } = await import('../js/projectModel.js');
const { audioEngine } = await import('../js/audio.js');
const { animations } = await import('../js/lights.js');
const { setDeviceProfile } = await import('../js/physicalInterface.js');
const { createDeviceProfile } = await import('../js/midi-profiles/ProfileRegistry.js');
const { SETTINGS_KEYS, setSwitchSetting } = await import('../js/settings.js');
const { CHORD_WINDOW_MS, ERROR_SHAKE_DURATION_MS, SCENE_BUTTONS_X } = await import('../js/constants.js');

interaction.initInteraction();

const emptyPads = () => Array.from({ length: 64 }, () => []);

/** Commits a project whose sampled steps carry fake buffers tagged with their position. */
function loadTestProject(pages) {
    const project = { id: 'flow', name: 'Flow', pages: pages.map((page, i) => ({ name: `P${i + 1}`, ...page })) };
    const runtime = normalizeProjectData(project);
    runtime.pages.forEach((pads, pageIndex) => pads.forEach((steps, padIndex) => steps.forEach((step, stepIndex) => {
        if (step.soundUrl) step.buffer = { pageIndex, padIndex, stepIndex, duration: 2 };
    })));
    resetProjectState();
    commitProject(runtime);
    setCurrentPage(0);
    interaction.setPadSource(null);
    interaction.resetPadStepCounters();
}

/** Replaces audioEngine.playBuffer for the duration of a test. */
function recordPlayback(t) {
    const played = [];
    const original = audioEngine.playBuffer;
    audioEngine.playBuffer = (buffer, key) => {
        played.push({ key, ...buffer });
        return buffer.duration;
    };
    t.after(() => { audioEngine.playBuffer = original; });
    return played;
}

/** Connects a real legacy Launchpad profile whose MIDI output records sent bytes. */
function connectLegacyLaunchpad(t) {
    const sent = [];
    const output = { send: (bytes) => sent.push([...bytes]) };
    const profile = createDeviceProfile('Launchpad S', output, { onmidimessage: null });
    setDeviceProfile(profile);
    t.after(() => setDeviceProfile(null));
    const messageFor = (x, y, colorName) => profile.buildColorMessage(x, y, profile.getColor(colorName));
    return { sent, messageFor };
}

/** Splits recorded batches into 3-byte MIDI messages. */
const messagesOf = (sent) => sent.flatMap(batch => Array.from({ length: batch.length / 3 }, (_, i) => batch.slice(i * 3, i * 3 + 3)));

test('pressing pads through the DOM plays the step buffer, lights the pad and round-robins', (t) => {
    const sounds = emptyPads();
    sounds[3] = ['a.wav', 'b.wav'];
    loadTestProject([{ sounds }]);
    const played = recordPlayback(t);

    const pad = launchpad.pads[3];
    pad.dispatch('mousedown');
    assert.equal(pad.classList.contains('pressed'), true, 'pressed pad shows as pressed');
    assert.equal(pad.classList.contains('active'), false, 'without a light it takes no colour');
    pad.dispatch('mouseup');
    assert.equal(pad.classList.contains('pressed'), false, 'released pad is cleared');
    pad.dispatch('mousedown');
    pad.dispatch('mouseout', { relatedTarget: null, buttons: 0 });
    assert.equal(pad.classList.contains('pressed'), true, 'without the button down, the pad may be held on the Launchpad');
    pad.dispatch('mouseout', { relatedTarget: null, buttons: 1 });
    assert.equal(pad.classList.contains('pressed'), false, 'leaving a pressed pad releases it');

    assert.deepEqual(played.map(p => [p.key, p.stepIndex]), [['project:0:3', 0], ['project:0:3', 1]]);
});

test('an empty pad still gives press feedback but plays nothing', (t) => {
    loadTestProject([{ sounds: emptyPads() }]);
    const played = recordPlayback(t);

    launchpad.pads[10].dispatch('mousedown');
    assert.equal(launchpad.pads[10].classList.contains('pressed'), true);
    launchpad.pads[10].dispatch('mouseup');
    assert.deepEqual(played, []);
});

test('a light synced to its sound lasts as long as the sample', (t) => {
    const sounds = emptyPads();
    const lights = emptyPads();
    sounds[0] = ['kick.wav'];
    lights[0] = ['test_light'];
    loadTestProject([{ sounds, lights, lightSyncToSound: emptyPads().map(() => [true]) }]);
    recordPlayback(t);

    const calls = [];
    animations.test_light = { on: (x, y, durationMs) => calls.push({ x, y, durationMs }) };
    t.after(() => { delete animations.test_light; });

    interaction.triggerPad(0);
    interaction.releasePad(0);
    assert.deepEqual(calls, [{ x: 0, y: 0, durationMs: 2000 }], 'fake sample lasts 2s');
});

test('page buttons switch pages, highlight the active one and light the physical button', (t) => {
    loadTestProject([{ sounds: emptyPads() }, { sounds: emptyPads() }]);
    const { sent, messageFor } = connectLegacyLaunchpad(t);

    launchpad.pageButtons[1].dispatch('mousedown');

    assert.equal(getCurrentPage(), 1);
    assert.deepEqual(launchpad.pageButtons.map(b => b.classList.contains('selected')), [false, true, false, false, false, false, false, false]);
    const messages = messagesOf(sent);
    assert.deepEqual(messages.find(m => m[1] === messageFor(SCENE_BUTTONS_X, 1, 'orange')[1]), messageFor(SCENE_BUTTONS_X, 1, 'orange'));
    assert.deepEqual(messages.find(m => m[1] === messageFor(SCENE_BUTTONS_X, 0, 'off')[1]), messageFor(SCENE_BUTTONS_X, 0, 'off'));
});

/** Page 1: pad 0 leads to page 2 on its second step, pad 1 to page 3, pad 2 to none. Page 2: pad 2. */
function loadPagedProject(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const sounds = emptyPads();
    const pageChanges = emptyPads();
    sounds[0] = ['a.wav', 'b.wav'];
    pageChanges[0] = [null, 1];
    pageChanges[1] = [2];
    sounds[2] = ['c.wav'];
    loadTestProject([{ sounds, pageChanges }, { sounds }, { sounds }]);
    return recordPlayback(t);
}

test('a pad leads to another page on the step that says so, after the other pads of its chord', t => {
    const played = loadPagedProject(t);
    interaction.triggerPad(0);
    t.mock.timers.tick(CHORD_WINDOW_MS);
    assert.equal(getCurrentPage(), 0, 'not on its first step');

    interaction.triggerPad(0);
    t.mock.timers.tick(CHORD_WINDOW_MS - 1);
    interaction.triggerPad(2);
    assert.equal(getCurrentPage(), 0);
    t.mock.timers.tick(1);
    assert.equal(getCurrentPage(), 1, 'the rest of the chord does not delay it');
    interaction.triggerPad(2);
    assert.deepEqual(played.map(({ key }) => key), ['project:0:0', 'project:0:0', 'project:0:2', 'project:1:2']);
});

test('a page chosen by hand, or the option turned off, wins over the pad', t => {
    loadPagedProject(t);
    interaction.triggerPad(1);
    interaction.changeSoundSet(1);
    t.mock.timers.tick(CHORD_WINDOW_MS);
    assert.equal(getCurrentPage(), 1);

    interaction.changeSoundSet(0);
    const { localStorage } = globalThis;
    t.after(() => { globalThis.localStorage = localStorage; });
    const saved = new Map();
    globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    setSwitchSetting(SETTINGS_KEYS.AUTO_PAGE_CHANGE, false);
    interaction.triggerPad(1);
    t.mock.timers.tick(CHORD_WINDOW_MS);
    assert.equal(getCurrentPage(), 0);
});

test('selecting a page the project does not have shakes the Launchpad and keeps the page', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    loadTestProject([{ sounds: emptyPads() }]);

    interaction.changeSoundSet(5);
    assert.equal(getCurrentPage(), 0);
    assert.equal(launchpad.launchpad.classList.contains('error-shake'), true);

    t.mock.timers.tick(ERROR_SHAKE_DURATION_MS);
    assert.equal(launchpad.launchpad.classList.contains('error-shake'), false, 'shake ends after its duration');
});

test('pages cannot change while a project is loading', () => {
    loadTestProject([{ sounds: emptyPads() }, { sounds: emptyPads() }]);
    beginLoadingProject();
    interaction.changeSoundSet(1);
    assert.equal(getCurrentPage(), 0);
    commitProject(getActiveProject());
});

test('top-row buttons on screen forward their position to the top-row functions', (t) => {
    loadTestProject([{ sounds: emptyPads() }]);
    const played = recordPlayback(t);
    const pressed = [];
    interaction.setTopRowHandlers({ press: index => pressed.push(index), sync: () => {} });
    t.after(() => interaction.setTopRowHandlers(null));

    launchpad.topButtons.forEach(button => {
        button.dispatch('mousedown');
        button.dispatch('mouseup');
    });
    assert.deepEqual(pressed, [0, 1, 2, 3, 4, 5, 6, 7], 'one call per press, left to right');
    assert.deepEqual(played, [], 'no pad plays');

    interaction.setTopRowHandlers(null);
    launchpad.topButtons[4].dispatch('mousedown');
    assert.equal(pressed.length, 8, 'without registered functions a press does nothing');
});

test('left-column buttons on screen (Pro MK3: l1 = Up, l2 = Down) forward their row', (t) => {
    const left = [1, 2].map(n => launchpad.launchpad.appendChild(createElement('div', { id: `l${n}`, className: 'grid-item-pro-aux grid-item-pro-left' })));
    const label = left[1].appendChild(createElement('span', { className: 'pro-btn-text' }));
    t.after(() => left.forEach(button => button.remove()));
    const rows = [];
    const presses = [];
    interaction.setTopRowHandlers({ press: index => presses.push(index), pressLeft: row => rows.push(row), sync: () => {} });
    t.after(() => interaction.setTopRowHandlers(null));

    left[0].dispatch('mousedown');
    label.dispatch('mousedown'); // a click on the printed label counts too
    assert.deepEqual(rows, [0, 1]);
    assert.deepEqual(presses, [], 'not a top-row press');
});

test('a registered pad source replaces the project for presses and paging', (t) => {
    loadTestProject([{ sounds: emptyPads() }, { sounds: emptyPads() }]);
    const played = recordPlayback(t);
    const pressed = [];
    const pages = [];
    interaction.setPadSource({
        getPadPlayback: (index) => ({
            step: { buffer: { source: 'draft', duration: 1 }, light: null, syncToSound: true, duration: 1 },
            stepIndex: 0,
            totalSteps: 1,
            soundKey: `draft:0:${index}`,
            counterKey: null
        }),
        onPadPress: (index) => pressed.push(index),
        onPageChange: (page) => pages.push(page)
    });
    t.after(() => interaction.setPadSource(null));

    launchpad.pads[7].dispatch('mousedown');
    launchpad.pageButtons[1].dispatch('mousedown');

    assert.deepEqual(pressed, [7]);
    assert.deepEqual(played.map(p => [p.key, p.source]), [['draft:0:7', 'draft']]);
    assert.deepEqual(pages, [1]);
    assert.equal(getCurrentPage(), 0, 'the project page is untouched while a source is active');
});

test('on screen a pad source can take the buttons around the grid, and drags cross them', (t) => {
    loadTestProject([{ sounds: emptyPads() }, { sounds: emptyPads() }]);
    const claimed = [];
    const dragged = [];
    interaction.setPadSource({
        getPadPlayback: () => null,
        onSideButtonPress: (x, y) => { claimed.push([x, y]); return true; },
        onPadDrag: (x, y) => dragged.push([x, y]),
        onDragEnd: () => dragged.push('end')
    });
    t.after(() => interaction.setPadSource(null));

    launchpad.pageButtons[1].dispatch('mousedown');
    assert.deepEqual(claimed, [[8, 1]]);
    assert.equal(getCurrentPage(), 0, 'the page does not change');

    launchpad.topButtons[3].dispatch('mouseover', { buttons: 1 }); // the stroke goes on over the top row
    launchpad.pads[2].dispatch('mouseover', { buttons: 1 }); // and onto pad (2,0)
    launchpad.pads[2].dispatch('mouseover', { buttons: 1 }); // the same pad again: nothing new
    globalThis.window.dispatchEvent({ type: 'mouseup' });
    assert.deepEqual(dragged, [[3, -1], [2, 0], 'end']);
});

test('a re-rendered Launchpad shows the project page again, unless a pad source owns the page buttons', (t) => {
    loadTestProject([{ sounds: emptyPads() }, { sounds: emptyPads() }]);
    interaction.changeSoundSet(1);
    const selected = () => launchpad.pageButtons.map(b => b.classList.contains('selected'));
    const reRender = () => { // the new markup starts with no page highlighted
        launchpad.pageButtons.forEach(b => b.classList.remove('selected'));
        globalThis.window.dispatchEvent(new CustomEvent('launchpad-view-changed'));
    };

    reRender();
    assert.deepEqual(selected(), [false, true, false, false, false, false, false, false]);

    interaction.setPadSource({ getPadPlayback: () => null });
    t.after(() => interaction.setPadSource(null));
    reRender();
    assert.deepEqual(selected(), Array(8).fill(false), 'the Studio Creator shows its own page, never the project one');
});
