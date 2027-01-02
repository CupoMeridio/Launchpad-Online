/**
 * Precomputed animations (a list of timed events played through the fade
 * engine): events may carry their own colour, used by multicolour lights
 * such as the firework and the hearts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { launchpad } = installBrowserStubs();
let clock = 0;
globalThis.performance = { now: () => clock };

const { fader, activeAnimations, scheduler } = await import('../js/animationEngine.js');
const { triggerAnimation, releaseAnimation, stopAllLights, animations } = await import('../js/lights.js');
const { PrecomputedAnimation } = await import('../js/animationClasses.js');
const { buildDoubleSweepEvents, buildSquareWaveEvents, buildSquareWaveReverseEvents, buildCornerEvents, buildShortCrossEvents, buildHalfCrossEvents, buildFlashCrossEvents, buildPlusEvents, buildRingsEvents, buildMirrorEvents, buildCenterSquareEvents } = await import('../js/animations/geometric.js');
const { buildCoolDownEvents } = await import('../js/animations/basic.js');
const { buildHeldRunEvents, buildRowFillEvents } = await import('../js/animations/directional.js');
const { webColorMap, LED_LEVELS } = await import('../js/webInterface.js');

/** Advances the animation loop to time `t`, in the same order as lights.js. */
function tick(t) {
    clock = t;
    scheduler.update(t);
    fader.update(t);
    for (const anim of activeAnimations) {
        if (anim.update(t)) activeAnimations.delete(anim);
    }
}

/** The indices (0-63) of the pads lit now. */
const litPads = () => launchpad.pads.flatMap((pad, index) => (pad.classList.contains('active') ? [index] : []));

/** The pads lit now, as "x,y x,y". */
const litNow = () => litPads().map(index => `${index % 8},${Math.floor(index / 8)}`).sort().join(' ');

/** Runs the loop frame by frame and returns the pads seen lit, with their colours. */
function play(untilMs) {
    const seen = new Map();
    for (let t = clock; t <= untilMs; t += 16) {
        tick(t);
        litPads().forEach(index => seen.set(index, launchpad.pads[index].style['--led-color']));
    }
    return seen;
}

test.beforeEach(() => {
    tick(clock + 1e7); // play the events still to come...
    tick(clock + 1e7); // ...and let them finish
    activeAnimations.clear();
    clock = 0;
});

test('events with their own colour light up even when the animation has none', () => {
    activeAnimations.add(new PrecomputedAnimation(null, 300, () => [
        { p: [0, 0], time: 0, dur: 200, color: 'red', mode: 'instant' },
        { p: [1, 0], time: 50, dur: 200, color: 'green', mode: 'instant' }
    ]));
    const seen = play(150);
    assert.equal(seen.get(0), webColorMap.red.baseColor);
    assert.equal(seen.get(1), webColorMap.green.baseColor);
});

// Legacy colours: without an RGB Launchpad the screen maps RGB-only colours to them.
test('an event colour wins over the animation colour; events without one use it', () => {
    activeAnimations.add(new PrecomputedAnimation('green', 300, () => [
        { p: [2, 0], time: 0, dur: 200, mode: 'instant' },
        { p: [3, 0], time: 0, dur: 200, color: 'amber', mode: 'instant' }
    ]));
    const seen = play(100);
    assert.equal(seen.get(2), webColorMap.green.baseColor);
    assert.equal(seen.get(3), webColorMap.amber.baseColor);
});

for (const name of ['firework', 'heart_fill', 'heart_simple', 'heart_wave']) {
    test(`"${name}" lights the Launchpad`, () => {
        triggerAnimation(name, 3, 3, 1.5);
        const seen = play(1500);
        assert.ok(seen.size >= 5, `${name} lit ${seen.size} pads`);
    });
}

for (const [name, colour] of [['heart_fill_amber', 'amber'], ['heart_simple_green', 'green'], ['heart_wave_amber', 'amber'], ['firework_green', 'green']]) {
    test(`"${name}" lights the Launchpad in ${colour} only`, () => {
        triggerAnimation(name, 3, 3, 1.5);
        const colours = new Set(play(1500).values());
        assert.deepEqual([...colours], [webColorMap[colour].baseColor]);
    });
}

test('the former heart names still play their red heart', () => {
    triggerAnimation('heart_simple', 3, 3, 1);
    const seen = play(500);
    assert.ok(seen.size >= 10);
    assert.deepEqual([...new Set(seen.values())], [webColorMap.red.baseColor]);
});

test('a half cross sends one light along the row and one along the column, to the farther edges only', () => {
    // The pads lit at each step (100 ms) of a light that lasts nine steps.
    const steps = (x, y) => {
        const events = buildHalfCrossEvents(x, y, 900);
        return Array.from({ length: 9 }, (_, step) => events
            .filter(({ time, dur }) => time <= step * 100 && time + dur > step * 100)
            .map(({ p }) => p.join()).sort().join(' '));
    };
    assert.deepEqual(steps(0, 0).slice(0, 3), ['0,0', '0,0 0,1 1,0', '0,1 0,2 1,0 2,0'], 'from a corner');
    assert.equal(steps(0, 0)[8], '0,7 7,0', 'it reaches the edges in the last step');
    assert.equal(Math.max(...buildHalfCrossEvents(0, 0, 900).map(({ time, dur }) => time + dur)), 900, 'it lasts the given duration');
    assert.deepEqual(steps(5, 6), [
        '5,6', '4,6 5,5 5,6', '3,6 4,6 5,4 5,5', '2,6 3,6 5,3 5,4', '1,6 2,6 5,2 5,3', '0,6 1,6 5,1 5,2', '0,6 5,0 5,1', '5,0', ''
    ], 'left and up from the bottom right; each light stops at its edge');
});

test('from any pad a half cross stays on the row and column of the pad, inside the grid', () => {
    for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
            const pads = buildHalfCrossEvents(x, y).map(({ p }) => p);
            assert.ok(pads.every(([px, py]) => (px === x || py === y) && Math.min(px, py) >= 0 && Math.max(px, py) < 8));
            assert.equal(new Set(pads.map(String)).size, pads.length, 'each pad lights once');
            assert.equal(pads.length, 1 + Math.max(x, 7 - x) + Math.max(y, 7 - y), 'both lights reach the farther edge');
        }
    }
});

test('the half cross is in the library and lights the pads at full brightness', () => {
    triggerAnimation('half_cross_red', 7, 0, 0.9);
    const seen = play(350);
    assert.deepEqual([...seen.keys()].sort((a, b) => a - b), [4, 5, 6, 7, 15, 23, 31]);
});

test('a square wave grows from the centre, or closes from the border with a trail', () => {
    // level of each ring, seen on one pad per ring: centre, second, third, border
    const rings = (events, ms) => [3, 2, 1, 0].map(x => {
        const event = events.find(({ p, time, dur }) => p.join() === `${x},3` && time <= ms && time + dur > ms);
        return event ? (event.level ?? 'full')[0] : '-';
    }).join('');
    const out = buildSquareWaveEvents(500);
    assert.deepEqual([50, 150, 250, 350, 450, 500].map(ms => rings(out, ms)), ['f---', 'ff--', '-ff-', '--ff', '---f', '----']);
    const back = buildSquareWaveReverseEvents(800);
    assert.deepEqual([50, 150, 250, 350, 450, 550, 650, 750, 800].map(ms => rings(back, ms)),
        ['---f', '--fm', '-fml', 'fmll', 'mlll', 'lll-', 'll--', 'l---', '----']);
    assert.equal(litAt(out, 50), '3,3 3,4 4,3 4,4');
    assert.equal(litAt(out, 450).split(' ').length, 28, 'the border');
    assert.equal(new Set(back.map(({ p }) => p.join())).size, 64);
    activeAnimations.clear();
    triggerAnimation('square_wave_red', 6, 1, 0.5);
    triggerAnimation('square_wave_reverse_red', 6, 1, 0.8);
    const [grow, close] = [...activeAnimations].map(({ events }) => events);
    assert.deepEqual([litAt(grow, 50), rings(close, 350)], ['3,3 3,4 4,3 4,4', 'fmll'], 'wherever the pressed pad is');
    activeAnimations.clear();
});

test('a pad covered by another light does not come back when the light under it changes brightness', () => {
    const steps = levels => levels.map(([color, level], i) => ({ p: [2, 3], time: i * 100, dur: 100, mode: 'steady', color, level }));
    const run = (levels, coverAt) => {
        tick(clock + 1e7);
        const start = clock;
        activeAnimations.add(new PrecomputedAnimation('red', 0, () => steps(levels)));
        return levels.map((_, i) => {
            tick(start + i * 100 + 5);
            if (i === coverAt) fader.add([2, 3], 'white', 20, 'instant');
            tick(start + i * 100 + 60);
            return litPads().length;
        }).join('');
    };
    const dimming = [[undefined, 'full'], [undefined, 'medium'], [undefined, 'low']];
    assert.equal(run(dimming), '111');
    assert.equal(run(dimming, 0), '000');
    assert.equal(run([['red', 'full'], ['red', 'low'], ['blue', 'low']], 0), '001', 'a new colour is a new light');
});

test('every library light with a brightness of its own shows it', () => {
    const checked = [];
    for (const name of Object.keys(animations).filter(key => /_red$|rainbow/.test(key) && animations[key].type === 'fixed')) {
        stopAllLights();
        triggerAnimation(name, 3, 4, 0.6);
        const events = [...activeAnimations][0]?.events?.filter(({ level }) => level && level !== 'full') ?? [];
        if (events.length === 0) continue;
        checked.push(name);
        assert.deepEqual([...new Set(events.map(({ mode }) => mode))], ['steady'], `${name}: the other modes choose the brightness themselves`);
    }
    assert.ok(checked.includes('square_wave_reverse_red') && checked.includes('square_frame_4x4_red'), checked.join());

    stopAllLights();
    const start = clock;
    triggerAnimation('square_frame_2x2_red', 0, 0, 0.3);
    const shown = [50, 150, 250].map(ms => {
        tick(start + ms);
        return Number(launchpad.pads[27].style['--led-level']);
    });
    assert.deepEqual(shown, [LED_LEVELS.full, LED_LEVELS.medium, LED_LEVELS.low]);
});

test('a square frame lights up and gets dimmer', () => {
    const sizes = { '2x2': [4, 3], '4x4': [12, 2], '6x6': [20, 1], '8x8': [28, 0] };
    for (const [size, [count, edge]] of Object.entries(sizes)) {
        activeAnimations.clear();
        triggerAnimation(`square_frame_${size}_red`, 6, 1, 0.3);
        const [{ events }] = activeAnimations;
        for (const [ms, level] of [[50, 'full'], [150, 'medium'], [250, 'low']]) {
            const lit = events.filter(({ time, dur }) => time <= ms && time + dur > ms);
            assert.equal(lit.length, count);
            assert.ok(lit.every(({ p: [x, y], level: seen }) => seen === level && (Math.min(x, y, 7 - x, 7 - y) === edge)));
        }
        assert.equal(litAt(events, 300), '');
    }
    activeAnimations.clear();
});

test('a double sweep runs down the left half and up the right half, with a trail', () => {
    const events = buildDoubleSweepEvents(930);
    const head = ms => events.filter(({ time }) => time <= ms + 0.01).slice(-2).map(({ p }) => p.join()).join(' ');
    assert.deepEqual([10, 30, 70, 90, 630].map(head), ['4,7 3,0', '5,7 2,0', '7,7 0,0', '4,6 3,1', '7,0 0,7']);
    assert.equal(new Set(events.map(({ p }) => p.join())).size, 64);
    assert.equal(litAt(events, 400).split(' ').length, 30, 'the trail');
    assert.equal(Math.round(Math.max(...events.map(({ time, dur }) => time + dur))), 930, 'fits the duration');
    activeAnimations.clear();
    triggerAnimation('double_sweep_blue', 6, 1, 0.93);
    assert.equal(litAt([...activeAnimations][0].events, 5), '4,7');
    activeAnimations.clear();
});

test('a square goes from the centre to its corner and stays there', () => {
    const at = (name, ms) => { activeAnimations.clear(); triggerAnimation(`corner_${name}_red`, 5, 5, 1); return litAt([...activeAnimations].at(-1).events, ms); };
    assert.deepEqual([10, 40, 60, 990, 1000].map(ms => at('top_left', ms)), ['2,3 3,2 3,3', '1,2 2,1 2,2', '0,0 0,1 1,0 1,1', '0,0 0,1 1,0 1,1', '']);
    assert.deepEqual(['top_right', 'bottom_left', 'bottom_right'].map(name => at(name, 10)), ['4,2 4,3 5,3', '2,4 3,4 3,5', '4,4 4,5 5,4']);
    assert.deepEqual(['top_right', 'bottom_left', 'bottom_right'].map(name => at(name, 500)), ['6,0 6,1 7,0 7,1', '0,6 0,7 1,6 1,7', '6,6 6,7 7,6 7,7']);
    assert.equal(litAt(buildCornerEvents([0, 0], 60), 40), '0,0 0,1 1,0 1,1', 'a short one is faster');
});

test('a short cross leaves the pad in three moves, two of them lit at a time', () => {
    const at = (x, y, ms) => litAt(buildShortCrossEvents(x, y, 100), ms);
    const near = '2,4 3,3 3,5 4,4';
    const far = '1,4 3,2 3,6 5,4';
    const together = (...lists) => lists.join(' ').split(' ').sort().join(' ');
    assert.deepEqual([10, 30, 60, 80, 100].map(ms => at(3, 4, ms)), ['3,4', together('3,4', near), together(near, far), far, '']);
    assert.equal(at(7, 0, 80), '5,0 7,2', 'two buttons away there is nothing outside the grid');
    assert.equal(at(7, 1, 80), '5,1 7,-1 7,3');
    const colors = buildShortCrossEvents(3, 4, 100, ['cyan', 'magenta', 'yellow']).map(({ color }) => color);
    assert.deepEqual(colors, ['cyan', ...Array(4).fill('magenta'), ...Array(4).fill('yellow')]);
    triggerAnimation('cross_short_neon', 3, 4);
    assert.deepEqual([...activeAnimations].at(-1).events.map(({ color }) => color), colors, 'the neon one has its own colours');
});

test('a plus lights the pad and its neighbours together, for the whole duration or while held', () => {
    const at = (x, y, ms) => litAt(buildPlusEvents(x, y, 100), ms);
    const plus = '2,4 3,3 3,4 3,5 4,4';
    assert.deepEqual([0, 99, 100].map(ms => at(3, 4, ms)), [plus, plus, '']);
    assert.equal(at(0, 7, 50), '0,6 0,7 1,7', 'only pads of the grid');

    triggerAnimation('plus_hold_red', 3, 4);
    tick(5000);
    assert.equal(litNow(), plus);
    releaseAnimation('plus_hold_red', 3, 4);
    tick(5100);
    assert.equal(litNow(), '');
});

test('a flash cross flashes the pad white, and its neighbours in the middle third', () => {
    triggerAnimation('flash_cross_red', 2, 5, 0.09);
    const seenAt = [0, 25, 35, 55, 65, 85, 95].map(ms => { tick(ms); return litNow(); });
    const cross = '1,5 2,4 2,5 2,6 3,5';
    assert.deepEqual(seenAt, ['2,5', '2,5', cross, cross, '2,5', '2,5', '']);

    triggerAnimation('flash_cross_red', 2, 5);
    const colors = play(clock + 60);
    assert.equal(colors.get(42), webColorMap.amber.baseColor, 'white, on this red and green Launchpad');
    assert.equal(colors.get(41), webColorMap.red.baseColor);
});

test('on the edges a flash cross also reaches the buttons around the grid', () => {
    const arms = (x, y) => buildFlashCrossEvents(x, y).slice(1).map(({ p }) => p.join()).sort();
    assert.deepEqual(arms(7, 0), ['6,0', '7,-1', '7,1', '8,0']);
    assert.deepEqual(arms(0, 7), ['-1,7', '0,6', '0,8', '1,7']);
});

test('rings leave the centre one after the other, until the last one has crossed the grid', () => {
    const at = (dur, ms) => buildRingsEvents(dur).filter(({ time, dur: d }) => time <= ms && time + d > ms).map(({ p }) => p.join());
    const centre = ['3,3', '4,3', '3,4', '4,4'];
    assert.deepEqual(at(420, 30), centre);
    assert.deepEqual(at(420, 390), ['0,0', '7,0', '0,7', '7,7'], 'a single ring ends in the corners');
    assert.deepEqual(at(420, 210).filter(p => centre.includes(p)), [], '420 ms: no second ring');
    assert.deepEqual(at(600, 210).filter(p => centre.includes(p)), centre, '600 ms: a second one after three steps');
    assert.equal(at(600, 210).length, 4 + 16);
    for (const dur of [100, 420, 1990, 2500]) {
        assert.ok(Math.abs(Math.max(...buildRingsEvents(dur).map(({ time, dur: d }) => time + d)) - dur) < 1e-6, 'it lasts the given duration');
        assert.equal(at(dur, dur * 0.999).length, 4, 'and ends with the corners');
    }
});

/** What one pad shows from its first light on, as "color level" step by step. */
const padStory = (events, x, y) => events.filter(({ p }) => p[0] === x && p[1] === y).sort((a, b) => a.time - b.time);

test('rainbow rings flow from the centre, with more rounds when they last longer', () => {
    const flow = dur => { triggerAnimation('rings_rainbow', 0, 0, dur / 1000); return [...activeAnimations].at(-1).events; };
    const events = flow(1200); // 20 steps: 6 to the corners, 2 rounds of 7 colours
    assert.deepEqual(padStory(events, 3, 3).map(({ color }) => color).slice(0, 8), ['red', 'orange', 'yellow', 'lime', 'green', 'sky', 'blue', 'red']);
    assert.equal(padStory(events, 3, 3).length, 14);
    assert.equal(padStory(events, 0, 7)[0].time, 360);
    assert.equal(padStory(flow(2040), 3, 3).length, 28);
    for (const { time, dur } of padStory(events, 7, 7)) assert.ok(Math.abs(time + dur - 1200) < 1e-6, 'every colour lasts until the next, the last one to the end');
});

test('fading rainbow rings spend a third of the time at each brightness', () => {
    triggerAnimation('rings_rainbow_fade', 0, 0, 3.96); // 132 steps
    const levels = padStory([...activeAnimations].at(-1).events, 4, 4).map(({ level }) => level);
    assert.deepEqual(['full', 'medium', 'low'].map(level => levels.filter(l => l === level).length), [42, 42, 42]);
    assert.deepEqual([levels[0], levels[41], levels[42], levels.at(-1)], ['full', 'full', 'medium', 'low']);
});

test('the diagonal rainbow enters from two facing edges and leaves from the other corners', () => {
    triggerAnimation('diagonal_rainbow', 0, 0, 2.28); // 38 steps: one round of 28
    const { events } = [...activeAnimations].at(-1);
    const startOf = (x, y) => Math.round(padStory(events, x, y)[0].time / 60);
    assert.deepEqual([[0, 4], [7, 3], [0, 7], [3, 4], [3, 7], [0, 3], [0, 0], [7, 7]].map(p => startOf(...p)), [0, 0, 3, 3, 6, 7, 10, 10]);
    assert.deepEqual(padStory(events, 0, 0).slice(0, 5).map(({ color, level }) => `${color} ${level}`),
        ['red full', 'red medium', 'red low', 'red medium', 'orange full']);
});

/** The pads a light has lit at `ms` from its start, as "x,y x,y". */
const litAt = (events, ms) => events
    .filter(({ time, dur }) => time <= ms && time + dur > ms).map(({ p }) => p.join()).sort().join(' ');

test('a run moves two pads at a time, then its last pads stay lit until the end', () => {
    const events = buildHeldRunEvents([[[0, 0], [1, 0], [2, 0]], [[7, 7], [6, 7], [5, 7]]], 1000);
    assert.equal(litAt(events, 0), '0,0 7,7');
    assert.equal(litAt(events, 25), '0,0 1,0 6,7 7,7');
    assert.equal(litAt(events, 50), '1,0 2,0 5,7 6,7');
    assert.equal(litAt(events, 75), '2,0 5,7');
    assert.equal(litAt(events, 999), '2,0 5,7');
    assert.equal(litAt(events, 1000), '');
});

test('a short run speeds up to reach its last pads in time', () => {
    const line = Array.from({ length: 8 }, (_, i) => [i, 0]);
    const events = buildHeldRunEvents([line], 90);
    assert.equal(events.at(-1).time, 70);
    assert.equal(Math.max(...events.map(({ time, dur }) => time + dur)), 90);
});

test('runs start and end where their name says', () => {
    const fullLine = make => Array.from({ length: 8 }, (_, i) => make(i)).sort().join(' ');
    const ends = {
        edge_runners_h: ['0,7 7,0', '0,0 7,7'],
        edge_runners_v: ['0,0 7,7', '0,7 7,0'],
        beam_top: ['3,0 4,0', '3,3 4,3'],
        beam_bottom: ['3,7 4,7', '3,4 4,4'],
        beam_left: ['0,3 0,4', '3,3 3,4'],
        beam_right: ['7,3 7,4', '4,3 4,4'],
        beam_top_left: ['0,0', '3,3'],
        beam_top_right: ['7,0', '4,3'],
        beam_bottom_left: ['0,7', '3,4'],
        beam_bottom_right: ['7,7', '4,4'],
        curtain_h: [`${fullLine(i => `${i},0`)} ${fullLine(i => `${i},7`)}`, `${fullLine(i => `${i},3`)} ${fullLine(i => `${i},4`)}`]
            .map(pads => pads.split(' ').sort().join(' ')),
        curtain_v: [`${fullLine(i => `0,${i}`)} ${fullLine(i => `7,${i}`)}`, `${fullLine(i => `3,${i}`)} ${fullLine(i => `4,${i}`)}`]
    };
    const startAndEnd = (name) => {
        const start = clock;
        triggerAnimation(name, 5, 2, 1);
        tick(start + 1);
        const first = litNow();
        for (let t = 16; t <= 500; t += 16) tick(start + t);
        const last = litNow();
        for (let t = 500; t <= 1100; t += 16) tick(start + t);
        assert.equal(litNow(), '', `${name} ends`);
        return [first, last];
    };
    Object.entries(ends).forEach(([name, [from, to]]) => {
        assert.deepEqual(startAndEnd(`${name}_red`), [from, to], name);
        assert.deepEqual(startAndEnd(`${name}_reverse_red`), [to, from], `${name}_reverse`);
    });
});

test('a diagonal runner leaves its last four pads lit; a line with gaps skips them', () => {
    const line = Array.from({ length: 8 }, (_, i) => [i, i]);
    assert.equal(litAt(buildHeldRunEvents([line], 1000, 4), 900), '4,4 5,5 6,6 7,7');
    // Lit only at steps 1-3: it starts one step late, and its own last pad stays lit.
    const events = buildHeldRunEvents([[null, [1, 0], [2, 0], [3, 0], null]], 1000);
    assert.equal(litAt(events, 0), '');
    assert.equal(litAt(events, 25), '1,0');
    assert.equal(litAt(events, 999), '3,0');
});

test('a row fill lights the row from the pad outwards and keeps it lit until the end', () => {
    const events = buildRowFillEvents(2, 5, 1000);
    assert.equal(litAt(events, 0), '2,5');
    assert.equal(litAt(events, 15), '1,5 2,5 3,5');
    assert.equal(litAt(events, 45), '0,5 1,5 2,5 3,5 4,5 5,5');
    assert.equal(litAt(events, 999).split(' ').length, 8);
    assert.equal(litAt(events, 1000), '');
    assert.equal(litAt(buildRowFillEvents(0, 0, 90), 89).split(' ').length, 8, 'a short one is faster');
});

test('a rainbow row fill goes from red to blue, and stays blue', () => {
    triggerAnimation('row_fill_rainbow', 0, 0, 2);
    const colorsOf = () => litPads().map(index => launchpad.pads[index].style['--led-color']);
    tick(1);
    assert.deepEqual(colorsOf(), [webColorMap.red.baseColor]);
    tick(46);
    assert.deepEqual(colorsOf(), ['lime', 'yellow', 'orange', 'red'].map(name => webColorMap[name].baseColor));
    play(240);
    assert.equal(animations.row_fill_rainbow.swatchColors.at(-1), 'blue'); // shown as green on this red and green Launchpad
    assert.deepEqual(colorsOf(), Array(8).fill(webColorMap.green.baseColor));
    tick(1990);
    assert.equal(litPads().length, 8);
    tick(2030);
    assert.deepEqual(litPads(), []);
});

test('a triangle sweep crosses its triangle and leaves the far side lit', () => {
    const sides = {
        triangle_sweep_top: '4,3 5,2 6,1 7,0',
        triangle_sweep_top_reverse: '0,0 1,1 2,2 3,3',
        triangle_sweep_bottom: '4,4 5,5 6,6 7,7',
        triangle_sweep_bottom_reverse: '0,7 1,6 2,5 3,4'
    };
    Object.entries(sides).forEach(([name, side]) => {
        const start = clock;
        triggerAnimation(`${name}_red`, 0, 0, 1);
        const lit = new Set();
        for (let t = 0; t <= 500; t += 5) {
            tick(start + t);
            litPads().forEach(index => lit.add(index));
        }
        assert.equal(litNow(), side, name);
        assert.equal(lit.size, 20, 'rows of 8, 6, 4 and 2 pads');
        tick(start + 2000);
    });
});

test('diagonal runners cross the grid from the corner their name says', () => {
    Object.entries({ down: [0, 63], down_reverse: [63, 0], up: [56, 7], up_reverse: [7, 56] }).forEach(([name, [from, to]]) => {
        const start = clock;
        const isLit = index => litPads().includes(index);
        triggerAnimation(`diagonal_runner_${name}_red`, 0, 0, 1);
        tick(start + 1);
        assert.deepEqual([isLit(from), isLit(to)], [true, false], `${name} starts`);
        for (let t = 16; t <= 500; t += 16) tick(start + t);
        assert.deepEqual([isLit(from), isLit(to)], [false, true], `${name} ends`);
        assert.equal(litPads().length, 4, `${name} leaves four pads lit`);
        tick(start + 2000);
    });
});

test('mirror lights the pressed pad and the one across the middle for the whole duration', () => {
    assert.equal(litAt(buildMirrorEvents(2, 1, 1000), 0), '2,1 2,6');
    assert.equal(litAt(buildMirrorEvents(2, 1, 1000), 999), '2,1 2,6');
    triggerAnimation('mirror_red', 5, 7, 1);
    assert.deepEqual([...play(500).keys()].sort((a, b) => a - b), [5, 61]);
});

test('a beam fill leaves the whole trail lit, a beam only its end', () => {
    const litAfterRun = (name) => {
        const start = clock;
        triggerAnimation(name, 0, 0, 1);
        for (let t = 0; t <= 900; t += 16) tick(start + t);
        const lit = litPads();
        tick(start + 2000);
        return lit;
    };
    assert.deepEqual(litAfterRun('beam_top_red'), [27, 28]);
    assert.deepEqual(litAfterRun('beam_fill_top_red'), [3, 4, 11, 12, 19, 20, 27, 28]);
    assert.deepEqual(litAfterRun('beam_fill_bottom_right_red'), [36, 45, 54, 63]);
    assert.deepEqual(litAfterRun('beam_fill_bottom_right_reverse_red'), [36, 45, 54, 63]);
});

const CENTRE_PADS = [18, 19, 20, 21, 26, 27, 28, 29, 34, 35, 36, 37, 42, 43, 44, 45];

test('center square lights the middle 4x4 for the whole duration, whatever pad is pressed', () => {
    triggerAnimation('center_square_red', 7, 0, 0.1);
    assert.deepEqual([...play(90).keys()].sort((a, b) => a - b), CENTRE_PADS);
    tick(200);
    assert.equal(fader.activeFades.size, 0);
    assert.equal(buildCenterSquareEvents(800).every(event => event.time === 0 && event.dur === 800), true);
});

test('every colour sequence light starts with the first colour of its name and reaches the last', () => {
    const names = Object.keys(animations).filter(name => animations[name].category === 'multicolor');
    assert.ok(names.length >= 20, `${names.length} lights`);
    names.forEach(name => {
        const [first, last] = name.match(/(red|green)_to_(red|green)$/).slice(1).map(color => webColorMap[color].baseColor);
        const start = clock;
        const colors = [];
        triggerAnimation(name, 3, 3, 1);
        for (let t = 0; t <= 3000; t += 16) {
            tick(start + t);
            colors.push(...litPads().map(index => launchpad.pads[index].style['--led-color']));
        }
        assert.equal(colors[0], first, `${name} starts`);
        assert.ok(colors.includes(last), `${name} ends`);
        tick(start + 1e6);
    });
});

test('the four held quadrants cover the grid without overlapping, and go off on release', () => {
    const covered = [];
    ['top_left', 'top_right', 'bottom_left', 'bottom_right'].forEach(corner => {
        const start = clock + 1e6;
        tick(start);
        const name = `quadrant_${corner}_hold_red`;
        triggerAnimation(name, 3, 3);
        tick(start + 5000);
        const lit = litPads();
        assert.equal(lit.length, 16, corner);
        assert.ok(lit.every(i => (i >> 3 < 4) === corner.startsWith('top') && (i % 8 < 4) === corner.endsWith('left')), corner);
        covered.push(...lit);
        animations[name].off(3, 3);
        tick(start + 5100);
        assert.deepEqual(litPads(), [], `${corner} released`);
    });
    assert.equal(new Set(covered).size, 64);
});

test('row_blink_hold and col_blink_hold blink the line of the pad until release', () => {
    const lines = { row_blink_hold_red: [40, 41, 42, 43, 44, 45, 46, 47], col_blink_hold_red: [2, 10, 18, 26, 34, 42, 50, 58] };
    for (const [name, line] of Object.entries(lines)) {
        triggerAnimation(name, 2, 5);
        const start = clock;
        const seen = [];
        for (let time = 1; time <= 200; time += 1) {
            tick(start + time);
            const lit = litPads();
            assert.ok(lit.length === 0 || lit.join() === line.join(), 'the whole line, or nothing');
            seen.push(lit.length > 0);
        }
        const flashes = seen.filter((on, i) => on && !seen[i - 1]).length;
        assert.equal(flashes, 3, 'one every 67 ms');
        assert.ok(seen.filter(Boolean).length < 80, 'dark most of the time');
        tick(start + 202);
        assert.equal(litPads().length, 8);
        releaseAnimation(name, 2, 5);
        tick(clock + 1);
        assert.deepEqual(litPads(), [], 'off at once, also in the middle of a flash');
        tick(clock + 300);
        assert.deepEqual(litPads(), []);
        assert.equal(activeAnimations.size, 0);
    }
});

test('sparkle_hold keeps the pressed pad lit with one random spark at a time, until release', t => {
    const added = t.mock.method(fader, 'add');
    triggerAnimation('sparkle_hold_amber', 2, 5);
    const sparks = [];
    for (let time = 0; time <= 60000; time += 16) {
        tick(time);
        const lit = litPads();
        assert.ok(lit.includes(42), 'the pressed pad never goes off');
        assert.ok(lit.length <= 2, 'one spark at most');
    }
    added.mock.calls.slice(1).forEach(({ arguments: [p, color] }) => {
        if (color === 'amber') sparks.push(p.join());
    });
    assert.ok(sparks.length > 1200, `${sparks.length} sparks in a minute`);
    assert.ok(sparks.every((p, i) => p !== sparks[i - 1]), 'never twice in a row in the same place');
    const places = new Set(sparks);
    assert.equal(places.has('2,5'), false);
    assert.equal([...places].filter(p => p.split(',').every(n => n >= 0 && n < 8)).length, 63, 'the whole grid');

    const count = added.mock.callCount();
    tick(clock + 600000); // hidden tab
    assert.equal(added.mock.callCount(), count + 2, 'the last spark goes off, a new one lights: the missed sparks are not replayed');
    releaseAnimation('sparkle_hold_amber', 2, 5);
    tick(clock + 1); // at once, also the spark just lit
    assert.deepEqual(litPads(), []);
    assert.equal(activeAnimations.size, 0);
});

test('cool down goes from white to its colour through a neighbouring hue, and ends dim', () => {
    const look = color => buildCoolDownEvents(3, 4, color, 700).map(({ time, dur, color: c, level }) => [time, dur, c, level]);
    assert.deepEqual(look('blue'), [
        [0, 100, 'white', 'full'], [100, 300, 'cyan', 'full'], [400, 200, 'blue', 'full'], [600, 100, 'blue', 'low']
    ]);
    assert.deepEqual(look('cyan').map(([, , c]) => c), ['white', 'cyan', 'cyan', 'cyan'], 'no hue in between');

    triggerAnimation('cool_down_red', 3, 4, 0.7);
    assert.deepEqual([...play(690).keys()], [35], 'only the pressed pad');
    play(740);
    assert.equal(litNow(), '', 'off after the given duration');
});
