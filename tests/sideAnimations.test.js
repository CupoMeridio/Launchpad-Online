/**
 * The lights made for the buttons around the grid: they never touch the pads,
 * last as long as asked, and run only over the buttons the Launchpad has.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs(); // a 16-button Launchpad: top row and right column

let clock = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true, writable: true });

const { fader, activeAnimations } = await import('../js/animationEngine.js');
const { animations, setRestingLight, stopAllLights, triggerAnimation, releaseAnimation } = await import('../js/lights.js');
const { setDeviceProfile, getLpColor } = await import('../js/physicalInterface.js');
const { createDeviceProfile } = await import('../js/midi-profiles/ProfileRegistry.js');
const { isLightPosition } = await import('../js/constants.js');
const {
    buildRunEvents, buildOpenEvents, buildFillEvents, buildMeterEvents, buildChaseEvents, buildBreatheEvents,
    buildPingPongEvents, buildEqualizerEvents, buildRainbowEvents
} = await import('../js/animations/side.js');

const lit = () => [...fader.activeFades.keys()];
const sideNames = Object.keys(animations).filter(name => animations[name].category === 'side');
/** One variant of each light, plus the multicolour ones. */
const sampleNames = sideNames.filter(name => animations[name].color === 'red' || !animations[name].color);

/** The buttons lit at each new state while a 1.6 s light plays, 10 ms at a time. */
function record(name, seconds = 1.6) {
    const states = [];
    triggerAnimation(name, 3, 3, seconds);
    const start = clock;
    for (; clock <= start + seconds * 1000 + 20; clock += 10) {
        fader.update(clock);
        for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
        const state = lit().sort().join(' ');
        if (state !== states.at(-1)) states.push(state);
    }
    return states;
}

const topRow = Array.from({ length: 8 }, (_, i) => `${i},-1`);
const rightColumn = Array.from({ length: 8 }, (_, i) => `8,${i}`);

test('side lights come in every colour, as their own category', () => {
    const inRed = sideNames.filter(name => animations[name].color === 'red');
    assert.equal(sideNames.filter(name => animations[name].color).length, inRed.length * 10);
    assert.equal(sideNames.filter(name => animations[name].sequence).length, 12, 'strip, fill and meter in two colour sequences');
    assert.equal(animations.side_rainbow.tier, 'rgb');
    assert.equal(animations.side_meter_vertical_green_to_red.tier, 'legacy');
});

test('every side light lights only side buttons, and ends in the time asked', (t) => {
    t.after(stopAllLights);
    for (const name of sampleNames) {
        const states = record(name);
        if (animations[name].type === 'momentary') {
            assert.ok(lit().length > 0, `${name} stays lit while held`);
            releaseAnimation(name, 3, 3);
        }
        for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
        assert.deepEqual(lit(), [], `${name} is over`);
        assert.equal(activeAnimations.size, 0);
        const positions = states.flatMap(state => state.split(' ')).filter(Boolean).map(key => key.split(',').map(Number));
        assert.ok(positions.length > 0, `${name} lights something`);
        assert.ok(positions.every(([x, y]) => isLightPosition(x, y) && [x, y].some(v => v === -1 || v === 8)), `${name} stays off the grid`);
    }
});

test('a dot runs along the 16 buttons of a normal Launchpad, one at a time, both ways', () => {
    const path = [...topRow, ...rightColumn];
    assert.deepEqual(record('side_dot_clockwise_red').filter(Boolean), path);
    assert.deepEqual(record('side_dot_counterclockwise_red').filter(Boolean), path.toReversed());
});

test('on a Pro the dot goes all the way round the 32 buttons', async (t) => {
    const { invalidatePadCache } = await import('../js/webInterface.js');
    const { SIDE_BUTTON_POSITIONS } = await import('../js/constants.js');
    const { createElement } = await import('./helpers/browserStubs.js');
    const query = globalThis.document.querySelectorAll;
    const buttons = SIDE_BUTTON_POSITIONS.map(p => Object.assign(createElement(), { dataset: { led: p.join(',') } }));
    globalThis.document.querySelectorAll = selector => (selector === '#Launchpad [data-led]' ? buttons : query(selector));
    invalidatePadCache();
    t.after(() => { globalThis.document.querySelectorAll = query; invalidatePadCache(); });

    const path = record('side_dot_clockwise_red', 3.2).filter(Boolean);
    assert.equal(new Set(path).size, 32);
    assert.deepEqual([path[0], path[7], path[8], path[15], path[16], path[23], path[24], path[31]],
        ['0,-1', '7,-1', '8,0', '8,7', '7,8', '0,8', '-1,7', '-1,0']);
});

test('the vertical bounce goes from the bottom up and back, on both columns', () => {
    const rows = record('side_bounce_vertical_red', 1.5).filter(Boolean);
    assert.deepEqual(rows, [7, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 6, 7].map(y => `-1,${y} 8,${y}`));
});

test('strip, fill and meter: how long each button stays lit', () => {
    const steps = [[[0, -1]], [[1, -1]], [[2, -1]], [[3, -1]]];
    const spans = events => events.map(({ time, dur }) => [time, time + dur]);
    assert.deepEqual(spans(buildRunEvents(steps, 600, 3, 'standard')), [[0, 300], [100, 400], [200, 500], [300, 600]]);
    assert.deepEqual(spans(buildFillEvents(steps, 800)), [[0, 400], [100, 500], [200, 600], [300, 700]], 'off in the same order');
    assert.deepEqual(spans(buildMeterEvents(steps, 800)), [[0, 800], [100, 700], [200, 600], [300, 500]], 'off backwards');
});

test('a side opens from its middle behind a white light, and closes the other way', () => {
    const at = (events, x, step) => {
        const now = events.filter(({ p, time, dur }) => p.join() === `${x},-1` && time <= step * 100 + 50 && time + dur > step * 100 + 50);
        const { color = 'own', level } = now.sort((a, b) => a.time - b.time).at(-1) ?? {};
        return level ? `${color} ${level}` : 'off';
    };
    const story = (closing, x) => Array.from({ length: 8 }, (_, step) => at(buildOpenEvents(700, closing), x, step));
    const lights = ['white full', 'own full', 'own medium', 'own low'];
    assert.deepEqual(story(false, 3), [...lights, 'off', 'off', 'off', 'off']);
    assert.deepEqual(story(false, 7), ['off', 'off', 'off', ...lights, 'off']);
    assert.deepEqual(story(true, 0), story(false, 3));
    assert.deepEqual(story(true, 4), story(false, 7));
});

const pairs = events => events.map(({ p, time }) => `${p}@${time}`);

test('loops go round while held, survive a pause, and each pad has its own', (t) => {
    t.after(stopAllLights);
    const path = [...topRow, ...rightColumn];
    const states = record('side_dot_loop_clockwise_red', 2).filter(Boolean); // 60 ms a button: more than a lap
    assert.deepEqual(states.slice(0, 18), [...path, ...path].slice(0, 18));

    triggerAnimation('side_dot_loop_clockwise_red', 0, 0); // another pad
    assert.equal(activeAnimations.size, 2);
    releaseAnimation('side_dot_loop_clockwise_red', 3, 3);
    clock += 60_000; // hidden tab
    for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
    assert.equal(activeAnimations.size, 1, 'the other pad still holds its loop');
    assert.ok(lit().length <= 2, 'the missed laps are not replayed');
    releaseAnimation('side_dot_loop_clockwise_red', 0, 0);
    fader.update(clock + 1000);
    assert.deepEqual(lit(), []);
});

test('pressing a pad again without a release restarts its held light, it does not add a second one', (t) => {
    t.after(stopAllLights);
    for (const name of ['side_dot_loop_clockwise_red', 'sparkle_hold_red']) {
        triggerAnimation(name, 3, 3);
        triggerAnimation(name, 3, 3);
        for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
        assert.equal(activeAnimations.size, 1, name);
        releaseAnimation(name, 3, 3);
        for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
        assert.equal(activeAnimations.size, 0, name);
    }
});

test('the sparks of sparkle_hold also reach every button around the grid', (t) => {
    t.after(stopAllLights);
    const keys = new Set(record('sparkle_hold_red', 60).flatMap(state => state.split(' ')));
    releaseAnimation('sparkle_hold_red', 3, 3);
    assert.deepEqual([...topRow, ...rightColumn].filter(key => !keys.has(key)), []);
});

test('the cross lights the buttons in line with the pad, the ripple spreads from them', () => {
    triggerAnimation('side_cross_red', 2, 5, 1);
    for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
    assert.deepEqual(lit().sort(), ['-1,5', '2,-1', '2,8', '8,5']);
    stopAllLights();
    assert.deepEqual(record('side_cross_red').filter(Boolean).length, 1, 'and only those');

    const visible = record('side_ripple_red').filter(Boolean).map(state => state.split(' ').filter(key => topRow.includes(key)));
    assert.deepEqual(visible[0], ['3,-1']);
    assert.deepEqual(visible[1], ['2,-1', '3,-1', '4,-1']);
});

test('collision and split mirror each other from the ends of the loop to its middle', (t) => {
    t.after(stopAllLights);
    const collision = record('side_collision_red').filter(Boolean);
    assert.equal(collision[0], '0,-1 8,7', 'from both ends');
    assert.ok(collision.some(state => state.split(' ').length === 32), 'then everything flashes');
    assert.equal(record('side_split_red').filter(Boolean)[0], '7,-1 8,0', 'from the corner between the two sides');
});

test('chase: pairs of buttons two apart, moving one button at a time', () => {
    const steps = Array.from({ length: 8 }, (_, i) => [[i, -1]]);
    const events = buildChaseEvents(steps, 1600);
    const litAt = time => events.filter(e => time >= e.time && time < e.time + e.dur).map(e => e.p[0]).sort();
    assert.deepEqual(litAt(50), [0, 1, 4, 5]);
    assert.deepEqual(litAt(150), [1, 2, 5, 6]);
    assert.deepEqual(litAt(250), [2, 3, 6, 7]);
    assert.deepEqual(litAt(1550), [0, 3, 4, 7]);
});

test('breathe, ping-pong and equalizer keep to their rhythm', () => {
    const levels = buildBreatheEvents(1000).filter(e => `${e.p}` === '0,-1');
    assert.deepEqual(levels.map(e => [e.time, e.level]), [[0, 'low'], [200, 'medium'], [400, 'full'], [600, 'medium'], [800, 'low']]);
    triggerAnimation('side_breathe_red', 0, 0, 1);
    for (const anim of activeAnimations) if (anim.update(clock)) activeAnimations.delete(anim);
    assert.equal(fader.activeFades.get('0,-1').config.level, 'low', 'the level reaches the LED');
    stopAllLights();
    const turns = buildPingPongEvents(800);
    assert.ok(turns.filter(e => e.time === 0).every(e => [-1, 8].includes(e.p[1])), 'rows first');
    assert.ok(turns.filter(e => e.time === 100).every(e => [-1, 8].includes(e.p[0])), 'then columns');
    for (let i = 0; i < 20; i++) {
        const events = buildEqualizerEvents(800);
        for (let beat = 0; beat < 8; beat++) {
            const xs = events.filter(e => e.p[1] === -1 && e.time <= beat * 100 && beat * 100 < e.time + e.dur).map(e => e.p[0]).sort();
            assert.deepEqual(xs, xs.map((_, x) => x), 'a bar has no holes');
            assert.ok(xs.length >= 1);
        }
    }
});

test('colour sequences change along the way; the rainbow turns by one button at a time', () => {
    const calls = [];
    const { add } = fader;
    fader.add = (p, color, ...rest) => { calls.push([`${p}`, color]); add.call(fader, p, color, ...rest); };
    try { record('side_meter_vertical_green_to_red'); } finally { fader.add = add; }
    const colorOf = Object.fromEntries(calls);
    assert.deepEqual([7, 6, 5, 4, 3, 2, 1, 0].map(y => colorOf[`8,${y}`]),
        ['green', 'green', 'green', 'amber', 'amber', 'amber', 'red', 'red'], 'like a level meter, from the bottom');

    const events = buildRainbowEvents(1600); // 16 buttons, 100 ms a move, two buttons a colour
    const colorAt = (x, time) => events.filter(e => `${e.p}` === `${x},-1` && e.time <= time).sort((a, b) => a.time - b.time).at(-1).color;
    assert.deepEqual([0, 1, 2, 3, 4].map(x => colorAt(x, 50)), ['red', 'red', 'orange', 'orange', 'yellow']);
    assert.deepEqual([0, 1, 2, 3, 4].map(x => colorAt(x, 150)), ['pink', 'red', 'red', 'orange', 'orange']);
    assert.ok(pairs(events).length === new Set(pairs(events)).size);
});

test('a held side light covers the active page, which shows again on release', (t) => {
    const sent = new Map();
    const output = { send: bytes => { for (let i = 0; i < bytes.length; i += 3) sent.set(`${bytes[i]},${bytes[i + 1]}`, bytes[i + 2]); } };
    setDeviceProfile(createDeviceProfile('Launchpad Mini', output, null));
    t.after(() => { stopAllLights(); setDeviceProfile(null); });
    setRestingLight([8, 2], 'orange');

    triggerAnimation('side_hold_green', 0, 0);
    assert.equal(sent.get(`144,${2 * 16 + 8}`), getLpColor('green'));
    assert.equal(sent.get('176,104'), getLpColor('green'), 'the top row too');
    releaseAnimation('side_hold_green', 0, 0);
    assert.equal(sent.get(`144,${2 * 16 + 8}`), getLpColor('orange'));
    assert.equal(sent.get('176,104'), getLpColor('off'));
});
