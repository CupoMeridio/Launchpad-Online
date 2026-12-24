/**
 * SIDE BUTTON ANIMATIONS (js/animations/side.js)
 *
 * Lights that play only on the buttons around the 8x8 grid, whatever pad
 * triggers them: holds, lights running around the Launchpad, up-and-down
 * movements, flashes. Only the cross and the ripple depend on that pad: they
 * start from the buttons in line with it. Most models have the top row and the right column; the Pro models
 * also have the left column and the bottom row.
 */

import { fader, activeAnimations } from '../animationEngine.js';
import { PrecomputedAnimation, createHeldAnimation, createMomentaryHold } from '../animationClasses.js';
import { getLightElement } from '../webInterface.js';
import {
    AUTOMAP_BUTTONS_Y, BOTTOM_BUTTONS_Y, LAUNCHPAD_COLS, LEFT_BUTTONS_X, SCENE_BUTTONS_X, SIDE_BUTTON_POSITIONS
} from '../constants.js';

const DEFAULT_DURATION_MS = 1000;
/** How many buttons the fading strip covers. */
const STRIP_LENGTH = 6;
const BLINK_COUNT = 4;
/** How many buttons the short tail of a comet covers. */
const COMET_LENGTH = 3;
/** Time a light looping while the pad is held spends on each button. */
const LOOP_STEP_MS = 60;
const RAINBOW_COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
const COLOR_SEQUENCES = {
    red_to_green: ['red', 'amber', 'green'],
    green_to_red: ['green', 'amber', 'red']
};

const LINE = Array.from({ length: LAUNCHPAD_COLS }, (_, i) => i);
const TOP_ROW = LINE.map(x => [x, AUTOMAP_BUTTONS_Y]);
const RIGHT_COLUMN = LINE.map(y => [SCENE_BUTTONS_X, y]);
const BOTTOM_ROW = LINE.map(x => [x, BOTTOM_BUTTONS_Y]);
const LEFT_COLUMN = LINE.map(y => [LEFT_BUTTONS_X, y]);

/** The whole loop, clockwise from the top-left button. */
const CLOCKWISE = [...TOP_ROW, ...RIGHT_COLUMN, ...[...BOTTOM_ROW].reverse(), ...[...LEFT_COLUMN].reverse()];

/** Buttons moving together, step by step: the columns from the bottom up, the rows from the left. */
const VERTICAL_STEPS = LINE.map(i => [RIGHT_COLUMN[7 - i], LEFT_COLUMN[7 - i]]);
const HORIZONTAL_STEPS = LINE.map(i => [TOP_ROW[i], BOTTOM_ROW[i]]);
const ROWS = [...TOP_ROW, ...BOTTOM_ROW];
const COLUMNS = [...LEFT_COLUMN, ...RIGHT_COLUMN];

/**
 * The loop as steps of one button each. Only the buttons of the Launchpad on
 * screen take part, so a light never spends time on sides that are not there.
 * @param {boolean} clockwise
 * @returns {Array<Array<[number, number]>>}
 */
function loopSteps(clockwise) {
    const path = CLOCKWISE.filter(([x, y]) => getLightElement(x, y)).map(p => [p]);
    return clockwise ? path : path.reverse();
}

/**
 * A light running along the steps, ending exactly at `dur`.
 * @param {Array<Array<[number, number]>>} steps
 * @param {number} dur
 * @param {number} length - Steps lit at the same time.
 * @param {'instant'|'standard'} mode - 'standard' fades the tail.
 */
export function buildRunEvents(steps, dur, length, mode) {
    const stepDelay = dur / (steps.length - 1 + length);
    return steps.flatMap((buttons, i) => buttons.map(p => ({ p, time: i * stepDelay, dur: length * stepDelay, mode })));
}

/** Steps an opening side takes: four to reach its ends, plus three for the tail to go off. */
const OPEN_STEPS = 7;

/**
 * Each side opens from its middle to its ends, or closes: a white light goes
 * ahead and leaves a tail that dims.
 * @param {number} dur
 * @param {boolean} [closing=false]
 */
export function buildOpenEvents(dur, closing = false) {
    const step = dur / OPEN_STEPS;
    return LINE.flatMap(i => {
        const fromMiddle = i < 4 ? 3 - i : i - 4;
        const start = closing ? 3 - fromMiddle : fromMiddle;
        return [TOP_ROW, RIGHT_COLUMN, BOTTOM_ROW, LEFT_COLUMN].flatMap(side => [
            { color: 'white', level: 'full' }, { level: 'full' }, { level: 'medium' }, { level: 'low' }
        // Each light lasts to the end of the tail: the next one takes over, with no gap between them.
        ].map((light, n) => ({ p: side[i], time: (start + n) * step, dur: (4 - n) * step, mode: 'steady', ...light })));
    });
}

/** The steps light up one after the other, then go off in the same order. */
export function buildFillEvents(steps, dur) {
    const stepDelay = dur / 2 / steps.length;
    return steps.flatMap((buttons, i) => buttons.map(p => ({ p, time: i * stepDelay, dur: dur / 2, mode: 'instant' })));
}

/** Like a level meter: the steps light up to the last one, then go off backwards. */
export function buildMeterEvents(steps, dur) {
    const stepDelay = dur / 2 / steps.length;
    return steps.flatMap((buttons, i) => buttons.map(p => (
        { p, time: i * stepDelay, dur: dur - 2 * i * stepDelay, mode: 'instant' }
    )));
}

/** Every button flashes together. */
export function buildBlinkEvents(dur) {
    const period = dur / BLINK_COUNT;
    return Array.from({ length: BLINK_COUNT }, (_, i) => (
        SIDE_BUTTON_POSITIONS.map(p => ({ p, time: i * period, dur: period / 2, mode: 'instant' }))
    )).flat();
}

/** Pairs of buttons, from the two ends of the loop to its middle. */
function convergingSteps() {
    const path = loopSteps(true).flat();
    return path.slice(0, path.length / 2).map((p, i) => [p, path[path.length - 1 - i]]);
}

/** Two comets meet halfway round, then every button flashes. */
export function buildCollisionEvents(dur) {
    const travel = dur * 0.6;
    return [
        ...buildRunEvents(convergingSteps(), travel, COMET_LENGTH, 'standard'),
        ...SIDE_BUTTON_POSITIONS.map(p => ({ p, time: travel, dur: dur - travel, mode: 'standard' }))
    ];
}

/** Pairs of lit buttons, two apart, moving along the steps like theatre lights. */
export function buildChaseEvents(steps, dur) {
    const moves = 16;
    const stepDelay = dur / moves;
    const events = [];
    steps.forEach((buttons, i) => {
        // Button i is lit during the moves m where (i - m) mod 4 is 1, then 0.
        for (let first = (i + 3) % 4 - 4; first < moves; first += 4) {
            const from = Math.max(first, 0);
            const to = Math.min(first + 2, moves);
            if (to > from) buttons.forEach(p => events.push({ p, time: from * stepDelay, dur: (to - from) * stepDelay, mode: 'instant' }));
        }
    });
    return events;
}

/** The buttons in line with the pad, then those next to them, up to the ends. */
function rippleSteps(x, y) {
    return LINE.map(distance => {
        const at = center => [...new Set([center - distance, center + distance])].filter(i => LINE.includes(i));
        return [
            ...at(x).flatMap(i => [TOP_ROW[i], BOTTOM_ROW[i]]),
            ...at(y).flatMap(i => [LEFT_COLUMN[i], RIGHT_COLUMN[i]])
        ];
    }).filter(buttons => buttons.length > 0);
}

/** Every button brightens, then dims. */
export function buildBreatheEvents(dur) {
    const levels = ['low', 'medium', 'full', 'medium', 'low'];
    // Each level lasts to the end: the next one takes over, with no gap between them.
    return levels.flatMap((level, i) => {
        const time = i * dur / levels.length;
        return SIDE_BUTTON_POSITIONS.map(p => ({ p, time, dur: dur - time, mode: 'steady', level }));
    });
}

/** Random buttons twinkle. */
export function buildSparkleEvents(dur) {
    const path = loopSteps(true).flat();
    const fadeDuration = dur / 5;
    return Array.from({ length: path.length * 2 }, () => ({
        p: path[Math.floor(Math.random() * path.length)],
        time: Math.random() * (dur - fadeDuration),
        dur: fadeDuration,
        mode: 'standard'
    }));
}

/** Rows and columns flash in turn. */
export function buildPingPongEvents(dur) {
    const turns = BLINK_COUNT * 2;
    const period = dur / turns;
    return Array.from({ length: turns }, (_, i) => (
        (i % 2 === 0 ? ROWS : COLUMNS).map(p => ({ p, time: i * period, dur: period, mode: 'instant' }))
    )).flat();
}

/** Each side is a bar that jumps to a random height at every beat. */
export function buildEqualizerEvents(dur) {
    const beats = 8;
    const beatDuration = dur / beats;
    const bars = [TOP_ROW, BOTTOM_ROW, [...LEFT_COLUMN].reverse(), [...RIGHT_COLUMN].reverse()];
    return bars.flatMap(bar => {
        const heights = Array.from({ length: beats }, () => 1 + Math.floor(Math.random() * bar.length));
        return bar.flatMap((p, i) => heights.flatMap((height, beat) => {
            if (i >= height || (beat > 0 && i < heights[beat - 1])) return []; // off, or already lit
            const next = heights.findIndex((h, b) => b > beat && i >= h);
            const end = next === -1 ? beats : next;
            return [{ p, time: beat * beatDuration, dur: (end - beat) * beatDuration, mode: 'instant' }];
        }));
    });
}

/** A rainbow going round the loop once. */
export function buildRainbowEvents(dur) {
    const path = loopSteps(true).flat();
    const band = path.length / RAINBOW_COLORS.length; // buttons per colour
    const stepDelay = dur / path.length;
    return path.flatMap((p, i) => path.flatMap((_, move) => {
        const place = (i - move + path.length) % path.length;
        if (move > 0 && place % band !== band - 1) return []; // same colour as before
        const time = move * stepDelay;
        // Lasts to the end: the next colour takes over, with no gap between them.
        return [{ p, time, dur: dur - time, mode: 'instant', color: RAINBOW_COLORS[Math.floor(place / band)] }];
    }));
}

/** Colours events by how far along the steps their button is, in equal parts. */
function tint(events, steps, colors) {
    const colorOf = new Map(steps.flatMap((buttons, i) => (
        buttons.map(p => [p, colors[Math.floor(i * colors.length / steps.length)]])
    )));
    return events.map(event => ({ ...event, color: colorOf.get(event.p) }));
}

/** A light going round and round until stopped, at the same speed on every model. */
class LoopAnimation {
    constructor(colorName, { clockwise, length, mode }) {
        Object.assign(this, { colorName, length, mode });
        this.path = loopSteps(clockwise).flat();
        this.startTime = performance.now();
        this.step = -1;
        this.stopped = false;
    }

    at(step) {
        return this.path[step % this.path.length];
    }

    update(now) {
        if (this.stopped || this.path.length === 0) return true;
        const current = Math.floor((now - this.startTime) / LOOP_STEP_MS);
        // After a pause (hidden tab) only the buttons still lit matter.
        for (this.step = Math.max(this.step, current - this.length); this.step < current;) {
            this.step++;
            fader.add(this.at(this.step), this.colorName, this.length * LOOP_STEP_MS, this.mode);
        }
        return false;
    }

    stop() {
        if (this.stopped) return;
        this.stopped = true;
        for (let step = Math.max(0, this.step - this.length + 1); step <= this.step; step++) {
            fader.add(this.at(step), 'off', 0, 'instant');
        }
    }
}

/** There and back again, without repeating the turning point. */
const thereAndBack = steps => [...steps, ...steps.slice(0, -1).reverse()];

/** Lit as long as the pad is held. */
const HOLDS = {
    side_hold: SIDE_BUTTON_POSITIONS,
    side_hold_rows: ROWS,
    side_hold_columns: COLUMNS
};

/** Going round as long as the pad is held. */
const LOOPS = {
    side_dot_loop_clockwise: { clockwise: true, length: 1, mode: 'instant' },
    side_dot_loop_counterclockwise: { clockwise: false, length: 1, mode: 'instant' },
    side_strip_loop_clockwise: { clockwise: true, length: STRIP_LENGTH, mode: 'standard' },
    side_strip_loop_counterclockwise: { clockwise: false, length: STRIP_LENGTH, mode: 'standard' }
};

const buildStripEvents = (steps, dur) => buildRunEvents(steps, dur, STRIP_LENGTH, 'standard');

/** Lights that also come in the two colour sequences, changing colour along the way. */
const SWEEPS = {
    side_strip_clockwise: { steps: () => loopSteps(true), build: buildStripEvents },
    side_strip_counterclockwise: { steps: () => loopSteps(false), build: buildStripEvents },
    side_fill_clockwise: { steps: () => loopSteps(true), build: buildFillEvents },
    side_fill_counterclockwise: { steps: () => loopSteps(false), build: buildFillEvents },
    side_meter_vertical: { steps: () => VERTICAL_STEPS, build: buildMeterEvents },
    side_meter_horizontal: { steps: () => HORIZONTAL_STEPS, build: buildMeterEvents }
};

/** Name -> events for a duration in ms (and the pad that triggers the light). */
const BUILDERS = {
    side_dot_clockwise: dur => buildRunEvents(loopSteps(true), dur, 1, 'instant'),
    side_dot_counterclockwise: dur => buildRunEvents(loopSteps(false), dur, 1, 'instant'),
    side_bounce_vertical: dur => buildRunEvents(thereAndBack(VERTICAL_STEPS), dur, 1, 'instant'),
    side_bounce_horizontal: dur => buildRunEvents(thereAndBack(HORIZONTAL_STEPS), dur, 1, 'instant'),
    side_chase_clockwise: dur => buildChaseEvents(loopSteps(true), dur),
    side_chase_counterclockwise: dur => buildChaseEvents(loopSteps(false), dur),
    side_collision: buildCollisionEvents,
    side_split: dur => buildRunEvents(convergingSteps().reverse(), dur, COMET_LENGTH, 'standard'),
    side_cross: (dur, x, y) => buildRunEvents(rippleSteps(x, y).slice(0, 1), dur, 1, 'standard'),
    side_ripple: (dur, x, y) => buildRunEvents(rippleSteps(x, y), dur, COMET_LENGTH, 'standard'),
    side_open: dur => buildOpenEvents(dur),
    side_close: dur => buildOpenEvents(dur, true),
    side_blink: buildBlinkEvents,
    side_ping_pong: buildPingPongEvents,
    side_breathe: buildBreatheEvents,
    side_sparkle: buildSparkleEvents,
    side_equalizer: buildEqualizerEvents
};

/** A light playing the events of `build(dur, x, y)` for the duration asked. */
const builtLight = (colorName, build) => ({
    on: (x, y, duration) => {
        activeAnimations.add(new PrecomputedAnimation(
            colorName, duration || DEFAULT_DURATION_MS, dur => build(dur, x, y)
        ));
    },
    type: 'fixed'
});

export function register(animations, colors) {
    colors.forEach(colorName => {
        Object.entries(HOLDS).forEach(([name, positions]) => {
            animations[`${name}_${colorName}`] = createMomentaryHold(colorName, () => positions);
        });
        Object.entries(LOOPS).forEach(([name, options]) => {
            animations[`${name}_${colorName}`] = createHeldAnimation(() => new LoopAnimation(colorName, options));
        });
        Object.entries(SWEEPS).forEach(([name, { steps, build }]) => {
            animations[`${name}_${colorName}`] = builtLight(colorName, dur => build(steps(), dur));
        });
        Object.entries(BUILDERS).forEach(([name, build]) => {
            animations[`${name}_${colorName}`] = builtLight(colorName, build);
        });
    });

    Object.entries(SWEEPS).forEach(([name, { steps, build }]) => {
        Object.entries(COLOR_SEQUENCES).forEach(([sequence, sequenceColors]) => {
            animations[`${name}_${sequence}`] = builtLight(null, dur => {
                const path = steps();
                return tint(build(path, dur), path, sequenceColors);
            });
        });
    });

    animations['side_rainbow'] = {
        ...builtLight(null, buildRainbowEvents),
        swatchColors: RAINBOW_COLORS
    };
}
