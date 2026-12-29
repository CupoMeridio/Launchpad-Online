/**
 * The Launchpad top row (js/topRowControls.js): one fixed function per button.
 * 5th: stop all sounds and lights; 6th: open / close the side menu; 8th: restart
 * the multi-step sequences; arrows: drive the project browser while it is open,
 * otherwise the side menu while it is open (Pro MK3: Up / Down in the left
 * column). Buttons with a function are lit on screen and on the hardware.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { launchpad, layout } = installBrowserStubs();

const { handleTopRowPress, handleLeftColumnPress, syncTopRowLights, topRowArrows, TOP_ROW } = await import('../js/topRowControls.js');
const { setSidebarOpen, isSidebarOpen } = await import('../js/sidebarNavigator.js');
const { audioEngine } = await import('../js/audio.js');
const { triggerAnimation } = await import('../js/lights.js');
const { activeAnimations, fader } = await import('../js/animationEngine.js');
const { setDeviceProfile } = await import('../js/physicalInterface.js');
const { createDeviceProfile } = await import('../js/midi-profiles/ProfileRegistry.js');
const { triggerPad, releasePad, setPadSource, resetPadStepCounters } = await import('../js/interaction.js');
const { commitProject, setCurrentPage } = await import('../js/projectState.js');
const { normalizeProjectData } = await import('../js/projectModel.js');

/** A legacy Launchpad whose LED messages are recorded (3 bytes each). */
function connectLegacyLaunchpad(t) {
    const sent = [];
    const profile = createDeviceProfile('Launchpad S', { send: bytes => sent.push([...bytes]) }, { onmidimessage: null });
    setDeviceProfile(profile);
    t.after(() => setDeviceProfile(null));
    const messages = () => sent.flatMap(batch => Array.from({ length: batch.length / 3 }, (_, i) => batch.slice(i * 3, i * 3 + 3)));
    const messageFor = (x, y, color) => profile.buildColorMessage(x, y, profile.getColor(color));
    return { sent, messages, messageFor };
}

const browserDialog = () => globalThis.document.getElementById('project-browser');
function setBrowserOpen(open) {
    if (open) browserDialog().setAttribute('open', '');
    else browserDialog().removeAttribute('open');
}

test('the 5th button stops every sound and every light', (t) => {
    const { sent, messages, messageFor } = connectLegacyLaunchpad(t);
    let stopped = 0;
    const original = audioEngine.stopAllSounds;
    audioEngine.stopAllSounds = () => { stopped += 1; };
    t.after(() => { audioEngine.stopAllSounds = original; });

    triggerAnimation('fade_red', 2, 2, 2);
    triggerAnimation('rain_down_green', 0, 0, 2);
    assert.ok(fader.activeFades.size + activeAnimations.size > 0, 'lights are running');
    sent.length = 0;

    assert.equal(handleTopRowPress(TOP_ROW.STOP_ALL), 'stop');
    assert.equal(stopped, 1, 'all sounds stopped');
    assert.equal(fader.activeFades.size, 0);
    assert.equal(activeAnimations.size, 0);
    assert.equal(launchpad.pads.some(pad => pad.classList.contains('active')), false, 'the screen grid is dark');
    assert.ok(messages().some(m => m.join() === messageFor(2, 2, 'off').join()), 'the hardware grid is turned off');
});

test('the 8th button restarts the sequences without disturbing a pad being held', (t) => {
    const sounds = Array.from({ length: 64 }, () => []);
    sounds[0] = ['a.wav', 'b.wav', 'c.wav'];
    const runtime = normalizeProjectData({ id: 'p', name: 'P', pages: [{ name: 'A', sounds }] });
    runtime.pages[0][0].forEach((step, index) => { step.buffer = { duration: 1, step: index }; });
    commitProject(runtime);
    setCurrentPage(0);
    setPadSource(null);
    resetPadStepCounters();
    const played = [];
    const original = audioEngine.playBuffer;
    audioEngine.playBuffer = (buffer) => { played.push(buffer.step); return 1; };
    t.after(() => { audioEngine.playBuffer = original; });

    triggerPad(0); releasePad(0);
    triggerPad(0); releasePad(0);
    triggerPad(0); // held: step 3
    assert.equal(handleTopRowPress(TOP_ROW.RESTART_SEQUENCES), 'restart');
    releasePad(0);
    assert.equal(launchpad.pads[0].classList.contains('pressed'), false, 'the held pad is still released normally');

    triggerPad(0); releasePad(0);
    assert.deepEqual(played, [0, 1, 2, 0], 'back to the first step');
});

test('the arrows act only while the browser or the menu is open, the browser first', () => {
    setBrowserOpen(false);
    setSidebarOpen(false);
    for (const index of [0, 1, 2, 3]) {
        assert.equal(handleTopRowPress(index), null, `arrow ${index + 1} does nothing with nothing open`);
    }
    setSidebarOpen(true);
    assert.equal(handleTopRowPress(1), 'menu', 'Down moves in the menu');
    setBrowserOpen(true);
    assert.equal(handleTopRowPress(1), 'browser', 'the browser, in front of the menu, comes first');
    assert.equal(handleTopRowPress(2), 'browser');
    assert.equal(browserDialog().getAttribute('open'), null, 'Left closes the browser');
    assert.equal(isSidebarOpen(), true, '...and the menu is still there');
    assert.equal(handleTopRowPress(6), null, 'the 7th button has no function');
    setSidebarOpen(false);
});

test('the 6th button opens the menu, and closes it together with the browser', () => {
    setBrowserOpen(false);
    setSidebarOpen(false);
    assert.equal(handleTopRowPress(TOP_ROW.MENU), 'menu-opened');
    assert.equal(layout.classList.contains('sidebar-open'), true);
    assert.equal(handleTopRowPress(TOP_ROW.MENU), 'menu-closed');
    assert.equal(isSidebarOpen(), false);

    handleTopRowPress(TOP_ROW.MENU);
    setBrowserOpen(true);
    assert.equal(handleTopRowPress(TOP_ROW.MENU), 'menu-closed');
    assert.equal(browserDialog().getAttribute('open'), null, 'the browser closes too');
    assert.equal(isSidebarOpen(), false);
});

test('arrows by model: the Pro MK3 has Left / Right on top and Up / Down in its left column', () => {
    assert.deepEqual(topRowArrows('classic'), ['up', 'down', 'left', 'right']);
    assert.deepEqual(topRowArrows('mk3'), ['up', 'down', 'left', 'right']);
    assert.deepEqual(topRowArrows('pro'), ['up', 'down', 'left', 'right']);
    assert.deepEqual(topRowArrows('pro-mk3'), ['left', 'right'], 'its 3rd and 4th buttons are Session and Note');

    setBrowserOpen(false);
    setSidebarOpen(true);
    assert.equal(handleLeftColumnPress(0), 'menu', 'Up');
    assert.equal(handleLeftColumnPress(1), 'menu', 'Down');
    assert.equal(handleLeftColumnPress(2), null, 'Clear and the rest have no function');
    setSidebarOpen(false);
    assert.equal(handleLeftColumnPress(0), null, 'nothing open, nothing to drive');
});

test('stop, menu and restart stay off; the arrows light up while they drive something', (t) => {
    const { messages, messageFor } = connectLegacyLaunchpad(t);
    const screen = index => globalThis.document.getElementById(`a${index + 1}`);

    setBrowserOpen(false);
    setSidebarOpen(false);
    syncTopRowLights();
    assert.equal(screen(0).classList.contains('top-action-arrow'), false, 'arrows are off while the browser is closed');
    assert.equal(screen(4).getAttribute('data-i18n-title'), 'launchpad.top.stopAll', 'translated tooltip');
    assert.equal(screen(5).getAttribute('data-i18n-title'), 'launchpad.top.menu');
    assert.equal(screen(7).getAttribute('data-i18n-title'), 'launchpad.top.restart');
    const lastFor = x => messages().filter(m => m[1] === messageFor(x, -1, 'off')[1]).at(-1)?.join();
    [0, 4, 5, 7].forEach(x => assert.equal(lastFor(x), messageFor(x, -1, 'off').join(), `button ${x + 1} off on the Launchpad`));
    [4, 5, 7].forEach(x => assert.equal(screen(x).className.includes('top-action'), false, `button ${x + 1} unlit on screen`));

    setBrowserOpen(true);
    syncTopRowLights();
    [0, 1, 2, 3].forEach(x => {
        assert.equal(screen(x).classList.contains('top-action-arrow'), true, `arrow ${x + 1} lit while the browser is open`);
        assert.equal(lastFor(x), messageFor(x, -1, 'green').join());
    });
    setBrowserOpen(false);
    syncTopRowLights();
    assert.equal(screen(0).classList.contains('top-action-arrow'), false);
    assert.equal(screen(0).getAttribute('data-i18n-title'), null, 'the tooltip goes with the function');

    setSidebarOpen(true);
    syncTopRowLights();
    assert.equal(screen(0).classList.contains('top-action-arrow'), true, 'the arrows light up for the menu too');
    assert.equal(screen(3).getAttribute('data-i18n-title'), 'launchpad.top.menuActivate', 'with the menu tooltips');
    setSidebarOpen(false);
});

test('on a Pro MK3 the left-column Up / Down light up with the other arrows', (t) => {
    const sent = [];
    const profile = createDeviceProfile('Launchpad Pro MK3', { send: bytes => sent.push([...bytes]) }, { onmidimessage: null });
    setDeviceProfile(profile);
    t.after(() => setDeviceProfile(null));
    const lastCc = cc => sent.flat().reduce((last, byte, i, all) => (i % 3 === 0 && byte === 0xB0 && all[i + 1] === cc ? all[i + 2] : last), null);

    setBrowserOpen(true);
    syncTopRowLights();
    assert.equal(lastCc(80), profile.getColor('green'), 'Up (CC 80) lit');
    assert.equal(lastCc(70), profile.getColor('green'), 'Down (CC 70) lit');
    assert.equal(lastCc(60), null, 'Clear untouched');
    setBrowserOpen(false);
    syncTopRowLights();
    assert.equal(lastCc(80), 0, 'off again once the browser is closed');
});

test('on a Pro (2015) the left column stays off: its arrows are on the top row', (t) => {
    const sent = [];
    setDeviceProfile(createDeviceProfile('Launchpad Pro', { send: bytes => sent.push([...bytes]) }, { onmidimessage: null }));
    t.after(() => setDeviceProfile(null));
    const sentCc = cc => sent.flat().some((byte, i, all) => i % 3 === 0 && byte === 0xB0 && all[i + 1] === cc && all[i + 2] !== 0);

    setBrowserOpen(true);
    syncTopRowLights();
    assert.ok(sentCc(91), 'the top-row Up is lit');
    assert.equal(sentCc(80), false, 'the first left-column button (Shift) is not');
    assert.equal(sentCc(70), false, 'nor the second (Click)');
    setBrowserOpen(false);
    syncTopRowLights();
});
