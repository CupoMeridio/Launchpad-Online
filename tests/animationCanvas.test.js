/**
 * The Studio's custom animation canvas on a (fake) legacy Launchpad: how many
 * LED messages drawing sends, and which parts of the panel it re-renders.
 * Legacy Launchpads take LED messages slowly, so a drag must send only the
 * pads that changed, while a click still repaints (and corrects) every pad.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { elements, launchpad, layout } = installBrowserStubs();
// The Studio also fills <select> elements, which the generic stubs lack.
const getStubElement = globalThis.document.getElementById;
globalThis.document.getElementById = (id) => {
    const element = getStubElement(id);
    element.options ??= [];
    return element;
};

const { initializeProjectCreator, openCreator } = await import('../js/creator/index.js');
const { creatorSession } = await import('../js/projectCreatorState.js');
const { getPadSource, claimSideButtonPress } = await import('../js/interaction.js');
const { setDeviceProfile, getLpColor } = await import('../js/physicalInterface.js');
const { LaunchpadLegacy } = await import('../js/midi-profiles/LaunchpadLegacy.js');

/** A legacy Launchpad whose output records every LED message (3 bytes each). */
function connectLegacyLaunchpad() {
    const messages = [];
    const output = {
        send(bytes) {
            for (let i = 0; i < bytes.length; i += 3) messages.push([bytes[i], bytes[i + 1], bytes[i + 2]]);
        }
    };
    setDeviceProfile(new LaunchpadLegacy(output, null));
    return messages;
}

/** Legacy notes are y * 16 + x, x = 8 being the page buttons; the top row takes CCs. */
const isGridPad = ([status, key]) => status === 0x90 && key % 16 < 8;
const gridMessages = messages => messages.filter(isGridPad);
/** A legacy Launchpad has 16 buttons around the grid: the top row and the page buttons. */
const sideMessages = messages => messages.filter(message => !isGridPad(message));
/** A full repaint: every pad and every button around the grid of a legacy Launchpad. */
const FULL_REPAINT = 64 + 16;
/** Drags over pads given by index, as the pointer would. */
const dragOverPads = indexes => indexes.forEach(index => pads.onPadDrag(index % 8, Math.floor(index / 8)));

/** Counts re-renders of the brush palette (part of the editor panel). */
function countPanelRenders() {
    const palette = elements.get('creator-anim-palette') ?? globalThis.document.getElementById('creator-anim-palette');
    const original = palette.replaceChildren.bind(palette);
    const counter = { renders: 0 };
    palette.replaceChildren = (...children) => {
        counter.renders++;
        return original(...children);
    };
    return counter;
}

initializeProjectCreator();
openCreator();
creatorSession.setCreatorView('animations');
creatorSession.createAnimation('Strokes');
const pads = getPadSource();

test('a drag sends one LED message per pad crossed; a click repaints every pad', () => {
    const messages = connectLegacyLaunchpad();
    assert.equal(gridMessages(messages).length, 64, 'connecting shows the frame being drawn');
    assert.equal(sideMessages(messages).length, 16, 'on the buttons around the grid too');
    messages.length = 0;

    pads.onPadPress(0); // click: paints (0,0) and repaints the whole Launchpad
    assert.equal(messages.length, FULL_REPAINT);
    messages.length = 0;

    dragOverPads([1, 2, 3, 2]); // dragging on, then back over (2,0)
    pads.onDragEnd();
    assert.deepEqual(messages, [[0x90, 0x01, 3], [0x90, 0x02, 3], [0x90, 0x03, 3]], 'red, only the 3 new pads');
    assert.equal(launchpad.pads[3].classList.contains('active'), true, 'the screen follows too');

    messages.length = 0;
    pads.onPadPress(9); // the next click corrects any LED changed by something else
    assert.equal(messages.length, FULL_REPAINT);
});

test('erasing by dragging sends only the pads turned off', () => {
    const messages = connectLegacyLaunchpad();
    creatorSession.clearActiveFrame();
    pads.onPadPress(0);
    dragOverPads([1, 2]);
    pads.onDragEnd();
    messages.length = 0;

    pads.onPadPress(1); // starts on a lit pad: the stroke erases
    messages.length = 0;
    dragOverPads([2, 5]); // (5,0) is already off: nothing to send
    pads.onDragEnd();
    assert.deepEqual(messages, [[0x90, 0x02, 0]]);
});

test('drawing does not re-render the editor panel; changing frame does', () => {
    connectLegacyLaunchpad();
    const counter = countPanelRenders();

    pads.onPadPress(20);
    dragOverPads([21, 22]);
    pads.onDragEnd();
    creatorSession.transformFrames('shiftDown');
    assert.equal(counter.renders, 0);

    creatorSession.addFrame();
    assert.equal(counter.renders, 1);
});

test('a reconnected device gets the whole frame, then only the changes', () => {
    connectLegacyLaunchpad();
    pads.onPadPress(30);
    const messages = connectLegacyLaunchpad(); // e.g. unplugged and plugged back in
    assert.equal(gridMessages(messages).length, 64, 'the whole frame, including the pads drawn before');
    assert.deepEqual(messages.find(([, key]) => key === 0x36), [0x90, 0x36, 3], 'pad (6,3) is red');
    messages.length = 0;
    dragOverPads([31]);
    pads.onDragEnd();
    assert.equal(messages.length, 1);
});

test('a light without colours never borrows a colour: dashed swatch and ring instead', async () => {
    const { paintLightSwatch, getAnimationColor } = await import('../js/creator/lightPicker.js');
    const { createElement } = await import('./helpers/browserStubs.js');

    const swatch = createElement('span');
    paintLightSwatch(swatch, ['blue']);
    assert.equal(swatch.classList.contains('is-colorless'), false);
    assert.ok(swatch.style['--preset-color'], 'a real blue light keeps its colour');
    paintLightSwatch(swatch, []);
    assert.equal(swatch.classList.contains('is-colorless'), true);
    assert.equal(swatch.style['--preset-color'], undefined, 'no stand-in colour');
    assert.equal(getAnimationColor('no-such-light'), null, 'unknown lights: same state as empty ones');

    // An empty custom animation on a pad: dashed ring, no colour.
    creatorSession.setCreatorView('pads');
    const id = creatorSession.createAnimation('Empty');
    creatorSession.setActivePadIndex(40);
    creatorSession.assignStepLight(40, 0, `custom:${id}`);
    const pad = launchpad.pads[40];
    assert.equal(pad.classList.contains('creator-pad-colorless'), true);
    assert.equal(pad.style['--creator-led-color'], undefined);

    // Its first painted pad gives it a colour.
    creatorSession.setCreatorView('animations');
    creatorSession.paintPad(0, 0);
    creatorSession.setCreatorView('pads');
    assert.equal(pad.classList.contains('creator-pad-colorless'), false);
    assert.ok(pad.style['--creator-led-color']);
});

test('the pad ring shows the most visible colour of a custom animation', async () => {
    const { webColorMap } = await import('../js/webInterface.js'); // the swatches' palette
    creatorSession.setCreatorView('animations');
    const id = creatorSession.createAnimation('Mostly blue');
    creatorSession.setBrush({ color: 'red', erase: false, tool: 'pencil' });
    creatorSession.paintPad(0, 0); // red drawn first, on one pad
    creatorSession.setBrush({ color: 'green' });
    creatorSession.paintPad(0, 1); // then green, on one pad
    creatorSession.setBrush({ color: 'blue' });
    [1, 2, 3, 4].forEach(x => creatorSession.paintPad(x, 0));

    creatorSession.setCreatorView('pads');
    creatorSession.setActivePadIndex(50);
    creatorSession.assignStepLight(50, 0, `custom:${id}`);
    assert.equal(launchpad.pads[50].style['--creator-led-color'], webColorMap.blue.baseColor, 'blue (4 pads); the old "middle colour in drawing order" rule gave green');
});

/** The last velocity a legacy LED received: notes y * 16 + x, the top row CC 104 + x. */
function lastVelocity(messages, x, y) {
    const [status, key] = y === -1 ? [0xB0, 104 + x] : [0x90, y * 16 + x];
    return messages.findLast(message => message[0] === status && message[1] === key)?.[2];
}

test('in the frame editor the buttons around the grid paint, instead of doing their own function', () => {
    creatorSession.setCreatorView('animations');
    const messages = connectLegacyLaunchpad();
    creatorSession.clearActiveFrame();
    const page = creatorSession.getActivePageIndex();
    const { color, level } = creatorSession.getBrush();

    assert.equal(claimSideButtonPress(8, 1), true, 'a page button paints');
    assert.deepEqual(creatorSession.getActiveFrame().pads['8,1'], { color, level });
    assert.equal(creatorSession.getActivePageIndex(), page, 'the page does not change');
    assert.equal(lastVelocity(messages, 8, 1), getLpColor(color, level), 'lit on the Launchpad');
    assert.ok(launchpad.pageButtons[1].style['--led-color'], 'and on screen');

    pads.onPadDrag(0, -1); // the stroke goes on over the top row
    pads.onDragEnd();
    assert.deepEqual(creatorSession.getActiveFrame().pads['0,-1'], { color, level });
    assert.equal(lastVelocity(messages, 0, -1), getLpColor(color, level));

    assert.equal(claimSideButtonPress(8, 1), true, 'pressing it again turns it off, like a pad');
    assert.equal(creatorSession.getActiveFrame().pads['8,1'], undefined);
});

test('the buttons hide their state while a frame is drawn on them, and show it again after', () => {
    const messages = connectLegacyLaunchpad();
    creatorSession.clearActiveFrame();
    const container = globalThis.document.getElementById('Launchpad');
    const page = creatorSession.getActivePageIndex();
    assert.equal(container.classList.contains('button-states-hidden'), true, 'no orange page or green arrows on screen');
    assert.equal(lastVelocity(messages, 8, page), getLpColor('off'), 'nor on the Launchpad');

    creatorSession.setCreatorView('pads');
    assert.equal(container.classList.contains('button-states-hidden'), false);
    assert.equal(lastVelocity(messages, 8, page), getLpColor('orange'), 'the draft page is orange again');
    assert.equal(claimSideButtonPress(8, 2), false, 'outside the frame editor the buttons do their own function');
    creatorSession.setCreatorView('animations');
});

test('the onion skin shows the previous frame on the buttons around the grid too, on screen only', () => {
    creatorSession.setCreatorView('animations');
    const messages = connectLegacyLaunchpad();
    creatorSession.clearActiveFrame();
    claimSideButtonPress(8, 3); // drawn on the frame
    creatorSession.setOnionSkin(true);
    creatorSession.addFrame(); // a new empty frame: the previous one shows underneath
    assert.equal(launchpad.pageButtons[3].dataset.onion, '', 'outlined on screen');
    assert.equal(lastVelocity(messages, 8, 3), getLpColor('off'), 'off on the Launchpad');

    creatorSession.setOnionSkin(false);
    assert.equal(launchpad.pageButtons[3].dataset.onion, undefined);
});

test('theme edits preview on the Launchpad while the Studio is open', () => {
    const { style } = globalThis.document.getElementById('Launchpad');
    creatorSession.setLayout({ rotation: 30, size: 80 });
    assert.equal(style.transform, 'rotate(30deg) scale(0.8)');
    creatorSession.setLayout({ rotation: 45 });
    assert.equal(style.transform, 'rotate(45deg) scale(0.8)', 'only the edited aspect changes');
});

// Runs last: it closes the Studio.
test('closing with unsaved changes asks first; leaving ends the Studio mode on the layout', () => {
    assert.equal(layout.dataset.studio, creatorSession.getStudioSubMode());
    creatorSession.setStudioSubMode('live');
    assert.equal(layout.dataset.studio, 'live');
    creatorSession.setStudioSubMode('edit');

    assert.equal(creatorSession.isDirty(), true, 'animations were drawn');
    const unsaved = globalThis.document.getElementById('creator-unsaved-dialog');
    globalThis.document.getElementById('creator-close').click();
    assert.equal(unsaved.open, true, 'save, discard or cancel?');
    assert.equal(creatorSession.isEditorActive(), true, 'nothing is lost yet');

    globalThis.document.getElementById('creator-unsaved-discard').click(); // leave without saving
    assert.equal(unsaved.open, false);
    assert.equal(creatorSession.isEditorActive(), false);
    assert.equal(layout.dataset.studio, undefined);
});
