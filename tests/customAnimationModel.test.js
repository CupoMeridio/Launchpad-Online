import assert from 'node:assert/strict';
import test from 'node:test';
import {
    customLightName,
    parseCustomLightName,
    padKey,
    parsePadKey,
    createCustomAnimation,
    createCustomAnimationId,
    normalizeCustomAnimation,
    normalizeCustomAnimations,
    compileCustomAnimation,
    scaleCompiledEvents,
    usesRgbOnlyColors,
    MIN_FRAME_DURATION_MS,
    MAX_FRAME_DURATION_MS,
    DEFAULT_FRAME_DURATION_MS,
    setFrameCell,
    floodFillFrame,
    transformFramePads,
    FRAME_TRANSFORMS,
    getShortestFrameMs,
    getNaturalDurationMs,
    MAX_REPEATS,
    getCustomAnimationColors
} from '../js/customAnimationModel.js';

const RED = { color: 'red', level: 'full' };
const RED_LOW = { color: 'red', level: 'low' };
const GREEN = { color: 'green', level: 'full' };

test('light names and pad keys', () => {
    assert.equal(customLightName('anim-1'), 'custom:anim-1');
    assert.equal(parseCustomLightName('custom:anim-1'), 'anim-1');
    assert.equal(parseCustomLightName('fade_red'), null);
    assert.equal(parseCustomLightName(null), null);

    assert.equal(padKey(3, 7), '3,7');
    assert.deepEqual(parsePadKey('3,7'), [3, 7]);
    assert.deepEqual(parsePadKey('8,0'), [8, 0], 'a scene button');
    assert.deepEqual(parsePadKey('0,-1'), [0, -1], 'a top-row button');
    assert.deepEqual(parsePadKey('-1,7'), [-1, 7], 'a left-column button (Pro)');
    assert.deepEqual(parsePadKey('7,8'), [7, 8], 'a bottom-row button (Pro)');
    for (const key of ['-1,-1', '8,8', '-1,8', '8,-1']) assert.equal(parsePadKey(key), null, `corner ${key}`);
    for (const key of ['9,0', '0,9', '-2,0', '0,-2', '10,1']) assert.equal(parsePadKey(key), null, `off the Launchpad: ${key}`);
    assert.equal(parsePadKey('a,b'), null);
});

test('new animations start with one empty frame and get unique ids', () => {
    assert.deepEqual(createCustomAnimation({ id: 'anim-1', name: 'Intro' }), {
        id: 'anim-1', name: 'Intro', playback: 'once', repeats: 1, frames: [{ duration: DEFAULT_FRAME_DURATION_MS, pads: {} }]
    });
    assert.equal(createCustomAnimationId([]), 'anim-1');
    assert.equal(createCustomAnimationId(['anim-1', 'anim-3']), 'anim-2');
});

test('normalization fills defaults and drops invalid cells', () => {
    const animation = normalizeCustomAnimation({
        id: 'a',
        playback: 'loop?',
        frames: [{
            duration: 1,
            pads: { '0,0': { color: 'red' }, '9,9': RED, '1,1': { color: 'no-such-colour' }, '2,2': { color: 'green', level: 'dim' } }
        }, { duration: 999999, pads: {} }]
    });
    assert.equal(animation.playback, 'once');
    assert.equal(animation.name, '');
    assert.equal(animation.frames[0].duration, MIN_FRAME_DURATION_MS, 'durations are clamped');
    assert.equal(animation.frames[1].duration, MAX_FRAME_DURATION_MS);
    assert.deepEqual(animation.frames[0].pads, { '0,0': RED, '2,2': GREEN }, 'level defaults to full; bad keys/colours dropped');

    assert.deepEqual(normalizeCustomAnimations(undefined), []);
    assert.equal(normalizeCustomAnimation({ id: 'b', frames: [] }).frames.length, 1, 'never without frames');
});

test('compilation emits one event per pad and run of the same colour', () => {
    const { events, duration } = compileCustomAnimation({
        frames: [
            { duration: 100, pads: { '0,0': RED, '1,0': RED } },
            { duration: 50, pads: { '0,0': RED, '1,0': GREEN } },   // 0,0 unchanged; 1,0 changes colour
            { duration: 200, pads: { '0,0': RED_LOW } }              // 0,0 changes level; 1,0 turns off
        ]
    });
    assert.equal(duration, 350);
    assert.deepEqual(events, [
        { p: [0, 0], time: 0, dur: 150, color: 'red', level: 'full' },
        { p: [1, 0], time: 0, dur: 100, color: 'red', level: 'full' },
        { p: [1, 0], time: 100, dur: 50, color: 'green', level: 'full' },
        { p: [0, 0], time: 150, dur: 200, color: 'red', level: 'low', continues: true }
    ]);
});

test('repeats play the frames in a row, once per count, only when the animation is not a loop', () => {
    const animation = { ...createCustomAnimation({ id: 'a' }), repeats: 3 };
    animation.frames = [{ duration: 100, pads: { '0,0': RED, '1,1': GREEN } }, { duration: 50, pads: { '1,1': GREEN } }];
    const { events, duration } = compileCustomAnimation(animation);
    assert.equal(duration, 450);
    assert.equal(getNaturalDurationMs(animation), 450);
    assert.deepEqual(events.filter(({ p }) => p[0] === 0).map(({ time, dur }) => [time, dur]), [[0, 100], [150, 100], [300, 100]]);
    assert.deepEqual(events.filter(({ p }) => p[0] === 1).map(({ time, dur }) => [time, dur]), [[0, 450]], 'a pad that never changes stays lit across the repeats');
    assert.equal(getShortestFrameMs(animation, 225), 25, 'a target duration is shared among the repeats');

    const loop = { ...animation, playback: 'hold' };
    assert.equal(compileCustomAnimation(loop).duration, 150);
    assert.equal(getNaturalDurationMs(loop), 150);
    assert.deepEqual([undefined, 0, 2.5, '3', MAX_REPEATS + 1, MAX_REPEATS].map(repeats => normalizeCustomAnimation({ id: 'a', repeats }).repeats),
        [1, 1, 1, 1, 1, MAX_REPEATS]);
});

test('a single frame compiles to steady lights for its duration; empty frames are pauses', () => {
    assert.deepEqual(compileCustomAnimation({ frames: [{ duration: 400, pads: { '7,7': GREEN } }] }), {
        events: [{ p: [7, 7], time: 0, dur: 400, color: 'green', level: 'full' }],
        duration: 400
    });
    const withPause = compileCustomAnimation({
        frames: [{ duration: 100, pads: { '0,0': RED } }, { duration: 100, pads: {} }, { duration: 100, pads: { '0,0': RED } }]
    });
    assert.deepEqual(withPause.events.map(e => [e.time, e.dur]), [[0, 100], [200, 100]]);
});

test('scaling keeps the proportions between frames', () => {
    const compiled = compileCustomAnimation({
        frames: [{ duration: 100, pads: { '0,0': RED } }, { duration: 300, pads: { '1,1': GREEN } }]
    });
    const stretched = scaleCompiledEvents(compiled, 800);
    assert.deepEqual(stretched.map(e => [e.time, e.dur]), [[0, 200], [200, 600]]);
    assert.equal(scaleCompiledEvents(compiled, 0), compiled.events, 'no target: natural speed');
    assert.equal(scaleCompiledEvents(compiled, 400), compiled.events, 'already the right length');
});

test('RGB-only colours are detected inside frames', () => {
    assert.equal(usesRgbOnlyColors({ frames: [{ duration: 100, pads: { '0,0': RED } }] }), false);
    assert.equal(usesRgbOnlyColors({ frames: [{ duration: 100, pads: {} }, { duration: 100, pads: { '0,0': { color: 'blue', level: 'full' } } }] }), true);
});

const BLUE = { color: 'blue', level: 'full' };
const keys = pads => Object.keys(pads).sort();

test('setting a cell never toggles: same cell is a no-op, null turns it off', () => {
    const frame = { duration: 100, pads: {} };
    assert.equal(setFrameCell(frame, 1, 1, RED), true);
    assert.equal(setFrameCell(frame, 1, 1, RED), false, 'already red: unchanged, not toggled off');
    assert.equal(setFrameCell(frame, 1, 1, BLUE), true);
    assert.deepEqual(frame.pads['1,1'], BLUE);
    assert.equal(setFrameCell(frame, 1, 1, null), true);
    assert.equal(setFrameCell(frame, 1, 1, null), false);
});

test('flood fill paints the connected region of identical pads only', () => {
    // A red vertical wall at x = 3 splits the grid into two off regions.
    const pads = {};
    for (let y = 0; y < 8; y++) pads[padKey(3, y)] = { ...RED };
    const frame = { duration: 100, pads };

    assert.equal(floodFillFrame(frame, 0, 0, BLUE), true);
    const blue = Object.entries(frame.pads).filter(([, cell]) => cell.color === 'blue').map(([key]) => key);
    assert.equal(blue.length, 24, 'the 3 x 8 region left of the wall');
    assert.ok(blue.every(key => Number(key.split(',')[0]) < 3));
    assert.equal(frame.pads['5,5'], undefined, 'the other side of the wall is untouched');

    assert.equal(floodFillFrame(frame, 3, 4, null), true, 'erasing the wall region');
    assert.equal(Object.values(frame.pads).some(cell => cell.color === 'red'), false);
    assert.equal(floodFillFrame(frame, 7, 7, null), false, 'filling off with off changes nothing');
});

test('transforms move, mirror and rotate the drawing; shifts wrap around', () => {
    const pads = { '0,0': RED, '7,3': BLUE };
    assert.deepEqual(keys(transformFramePads(pads, 'shiftLeft')), ['6,3', '7,0']);
    assert.deepEqual(keys(transformFramePads(pads, 'shiftDown')), ['0,1', '7,4']);
    assert.deepEqual(keys(transformFramePads(pads, 'flipHorizontal')), ['0,3', '7,0']);
    assert.deepEqual(keys(transformFramePads(pads, 'flipVertical')), ['0,7', '7,4']);
    assert.deepEqual(transformFramePads(pads, 'rotateClockwise')['7,0'], RED, 'top-left goes top-right');
    assert.equal(transformFramePads(pads, 'nope'), null);

    // Inverse pairs and full cycles give the drawing back.
    let rotated = pads;
    for (let i = 0; i < 4; i++) rotated = transformFramePads(rotated, 'rotateClockwise');
    assert.deepEqual(rotated, pads);
    assert.deepEqual(transformFramePads(transformFramePads(pads, 'rotateClockwise'), 'rotateCounterClockwise'), pads);
    let shifted = pads;
    for (let i = 0; i < 8; i++) shifted = transformFramePads(shifted, 'shiftRight');
    assert.deepEqual(shifted, pads);
    assert.equal(Object.keys(FRAME_TRANSFORMS).length, 8);

    const copy = transformFramePads(pads, 'flipVertical');
    copy['0,7'].color = 'green';
    assert.equal(pads['0,0'].color, 'red', 'cells are copied');
});

test('flood fill stays where it starts: on the grid, or on the buttons around it', () => {
    const frame = { duration: 100, pads: {} };
    assert.equal(floodFillFrame(frame, 2, 2, BLUE), true);
    assert.equal(Object.keys(frame.pads).length, 64, 'the whole grid, not the buttons around it');
    assert.ok(Object.keys(frame.pads).every(key => key.split(',').every(v => v >= 0 && v <= 7)));

    const buttons = { duration: 100, pads: { '3,-1': { ...RED } } };
    assert.equal(floodFillFrame(buttons, 0, -1, BLUE), true);
    assert.deepEqual(Object.keys(buttons.pads).sort(), ['0,-1', '1,-1', '2,-1', '3,-1'], 'along the top row, up to the red button');
    assert.equal(buttons.pads['3,-1'].color, 'red');

    const column = { duration: 100, pads: {} };
    floodFillFrame(column, 8, 4, BLUE);
    assert.deepEqual(Object.keys(column.pads).sort(), Array.from({ length: 8 }, (_, y) => `8,${y}`).sort(),
        'the scene column only: corners hold no button, so it does not turn onto the top row');
});

test('transforms on the buttons around the grid: shifts move them along their line, mirrors and rotations turn the whole Launchpad', () => {
    const pads = { '0,-1': RED, '8,2': BLUE, '-1,5': GREEN, '4,8': RED };
    assert.deepEqual(keys(transformFramePads(pads, 'shiftLeft')), ['-1,5', '3,8', '7,-1', '8,2'], 'top and bottom rows move, side columns stay');
    assert.deepEqual(keys(transformFramePads(pads, 'shiftDown')), ['-1,6', '0,-1', '4,8', '8,3'], 'side columns move, top and bottom rows stay');
    assert.deepEqual(keys(transformFramePads(pads, 'flipHorizontal')), ['-1,2', '3,8', '7,-1', '8,5']);
    assert.deepEqual(keys(transformFramePads(pads, 'flipVertical')), ['-1,2', '0,8', '4,-1', '8,5']);
    assert.deepEqual(keys(transformFramePads(pads, 'rotateClockwise')), ['-1,4', '2,-1', '5,8', '8,0'], 'the top row turns into the scene column');
    for (const name of Object.keys(FRAME_TRANSFORMS)) {
        assert.ok(Object.keys(transformFramePads(pads, name)).every(key => parsePadKey(key)), `${name} keeps every button on the Launchpad`);
    }
    let shifted = pads;
    for (let i = 0; i < 8; i++) shifted = transformFramePads(shifted, 'shiftUp');
    assert.deepEqual(shifted, pads, 'eight shifts bring the drawing back');
});

test('buttons around the grid compile and validate like pads', () => {
    const animation = normalizeCustomAnimation({ id: 'frame', playback: 'once', frames: [{ duration: 100, pads: { '8,0': RED, '0,-1': BLUE, '-1,-1': RED } }] });
    assert.deepEqual(Object.keys(animation.frames[0].pads).sort(), ['0,-1', '8,0'], 'corners are dropped');
    const { events } = compileCustomAnimation(animation);
    assert.deepEqual(events.map(event => event.p), [[0, -1], [8, 0]]);
});

test('shortest frame accounts for stretching to a target duration', () => {
    const animation = createCustomAnimation({ id: 'a' });
    animation.frames = [{ duration: 100, pads: {} }, { duration: 300, pads: {} }];
    assert.equal(getShortestFrameMs(animation), 100);
    assert.equal(getShortestFrameMs(animation, 200), 50, 'compressed to half');
    assert.equal(getShortestFrameMs(animation, 800), 200, 'stretched to double');
});

test('animation colours are ordered by how visible they are, not by drawing order', () => {
    const cells = (color, count) => Object.fromEntries(Array.from({ length: count }, (_, x) => [padKey(x, 0), { color, level: 'full' }]));
    const animation = createCustomAnimation({ id: 'a' });
    animation.frames = [
        { duration: 100, pads: { ...cells('red', 1), '0,1': { color: 'blue', level: 'low' }, '1,1': { color: 'blue', level: 'low' } } },
        { duration: 500, pads: cells('green', 1) },
        { duration: 100, pads: cells('blue', 3) }
    ];
    // red 1x100 = 100, blue 2x100 + 3x100 = 500, green 1x500 = 500
    assert.deepEqual(getCustomAnimationColors(animation), ['blue', 'green', 'red'],
        'drawn first, red is still last; blue and green tie and keep their order of appearance');

    animation.frames[0].pads = { ...cells('red', 8) }; // red 800 now dominates
    assert.equal(getCustomAnimationColors(animation)[0], 'red');
    assert.deepEqual(getCustomAnimationColors(createCustomAnimation({ id: 'empty' })), []);
});
