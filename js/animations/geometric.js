/**
 * GEOMETRIC ANIMATIONS (js/animations/geometric.js)
 * 
 * Provides geometric patterns: explosions, crosses, waves, rotations, spirals,
 * and momentary shape holds.
 */

import { activeAnimations, fader } from '../animationEngine.js';
import { RAINBOW, isLightPosition } from '../constants.js';
import {
    PrecomputedAnimation,
    maxCornerDistance,
    buildCrossEvents,
    buildReverseCrossEvents,
    buildWaveEvents,
    createHeldAnimation,
    createMomentaryHold
} from '../animationClasses.js';

/**
 * Pads on the square ring at Chebyshev distance `dist` from (x, y) that lie
 * inside the 8x8 grid, column by column.
 * @param {number} x
 * @param {number} y
 * @param {number} dist
 * @returns {Array<[number, number]>}
 */
function squareRingCells(x, y, dist) {
    const cells = [];
    for (let dx = -dist; dx <= dist; dx++) {
        for (let dy = -dist; dy <= dist; dy++) {
            const onRing = Math.abs(dx) === dist || Math.abs(dy) === dist;
            const tx = x + dx;
            const ty = y + dy;
            if (onRing && tx >= 0 && tx < 8 && ty >= 0 && ty < 8) cells.push([tx, ty]);
        }
    }
    return cells;
}

export function buildSquareExpansionEvents(x, y, stepDelay, fadeDuration, reverse = false) {
    const events = [];
    for (let step = 0; step < 8; step++) {
        const dist = reverse ? 7 - step : step;
        const time = step * stepDelay;
        squareRingCells(x, y, dist).forEach(p => events.push({ p, time, dur: fadeDuration }));
    }
    return events;
}

/** The pressed pad and its mirror image across the middle of the grid (above or below), lit for the whole duration. */
export function buildMirrorEvents(x, y, dur = 500) {
    return [[x, y], [x, 7 - y]].map(p => ({ p, time: 0, dur, mode: 'instant' }));
}

/** The 4x4 square in the middle of the grid. */
const CENTER_SQUARE = [2, 3, 4, 5].flatMap(y => [2, 3, 4, 5].map(x => [x, y]));

/** The square in the middle of the grid, lit for the whole duration. */
export function buildCenterSquareEvents(dur = 500) {
    return CENTER_SQUARE.map(p => ({ p, time: 0, dur, mode: 'instant' }));
}

/** The four square rings around the centre of the grid, from the 2x2 in the middle to the border. */
const SQUARE_RINGS = [0, 1, 2, 3].map(ring => Array.from({ length: 64 }, (_, i) => [i % 8, i >> 3])
    .filter(([x, y]) => Math.max(Math.abs(x - 3.5), Math.abs(y - 3.5)) - 0.5 === ring));

/** A square grows from the centre of the grid to the border, two rings at a time. */
export function buildSquareWaveEvents(dur = 500) {
    const step = dur / 5;
    return SQUARE_RINGS.flatMap((pads, i) => pads.map(p => ({ p, time: i * step, dur: step * 2, mode: 'instant' })));
}

/** A square closes from the border to the centre of the grid; every ring leaves a trail that gets dimmer. */
export function buildSquareWaveReverseEvents(dur = 500) {
    const step = dur / 8;
    return [...SQUARE_RINGS].reverse().flatMap((pads, i) => pads.flatMap(p => [
        { p, time: i * step, dur: step, mode: 'steady', level: 'full' },
        { p, time: (i + 1) * step, dur: step, mode: 'steady', level: 'medium' },
        { p, time: (i + 2) * step, dur: step * 3, mode: 'steady', level: 'low' }
    ]));
}

/**
 * A square frame lights up, then gets dimmer in three equal steps.
 * @param {Array<[number, number]>} pads - One of SQUARE_RINGS.
 * @param {number} [dur=300]
 */
export function buildSquareFrameEvents(pads, dur = 300) {
    const step = dur / 3;
    return ['full', 'medium', 'low'].flatMap((level, i) =>
        pads.map(p => ({ p, time: i * step, dur: step, mode: 'steady', level })));
}

/** Steps a light of the double sweep stays on: its trail. The two lights move in turn, one pad each step. */
const SWEEP_TRAIL_STEPS = 30;

/** Two lights with a trail run over the grid row by row: one goes down the left half, the other up the right half. */
export function buildDoubleSweepEvents(dur = 900) {
    const step = dur / (63 + SWEEP_TRAIL_STEPS);
    return Array.from({ length: 64 }, (_, i) => {
        const column = (i >> 1) % 4;
        const row = i >> 3;
        const p = i % 2 === 0 ? [4 + column, 7 - row] : [3 - column, row];
        return { p, time: i * step, dur: step * SWEEP_TRAIL_STEPS, mode: 'instant' };
    });
}

/** Rings: ms of one step, steps a ring takes to cross the grid, and steps between one ring and the next. */
const RING_STEP_MS = 60;
const RING_STEPS = 7;
const RING_GAP = 3;

/** Steps from the centre of the grid to a pad, along rows and columns: 0 for the four in the middle, 6 in the corners. */
const ringOf = (x, y) => Math.abs(x - 3.5) + Math.abs(y - 3.5) - 1;

/** Diamond rings leave the centre one after the other; a longer duration has more rings, not slower ones. */
export function buildRingsEvents(dur = 2000) {
    const rings = 1 + Math.max(0, Math.round((dur / RING_STEP_MS - RING_STEPS) / RING_GAP));
    const step = dur / (RING_STEPS + (rings - 1) * RING_GAP);
    const events = [];
    for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
            for (let ring = 0; ring < rings; ring++) {
                events.push({ p: [x, y], time: (ring * RING_GAP + ringOf(x, y)) * step, dur: step, mode: 'instant' });
            }
        }
    }
    return events;
}

/**
 * Steps before the rainbow reaches a pad from the two edges facing each other:
 * down the lower left half of the grid and back up the upper left one; the
 * right half is the same, upside down.
 */
function stripeOf(x, y) {
    if (x > 3) return stripeOf(7 - x, 7 - y);
    return y > 3 ? x + y - 4 : 10 - x - y;
}

/**
 * The lights the rainbow flows through: the steps before it reaches a pad, the
 * most they can be, what each pad then goes through again and again, and the
 * ms of a step. `fade`: a third of the time each at full, medium and low light.
 */
const FLOWS = {
    rings_rainbow: { delayOf: ringOf, maxDelay: 6, round: RAINBOW.map(color => ({ color })), stepMs: 60 },
    rings_rainbow_fade: { delayOf: ringOf, maxDelay: 6, round: RAINBOW.map(color => ({ color })), stepMs: 30, fade: true },
    diagonal_rainbow: {
        delayOf: stripeOf,
        maxDelay: 10,
        round: RAINBOW.flatMap(color => ['full', 'medium', 'low', 'medium'].map(level => ({ color, level }))),
        stepMs: 60
    }
};

/** A longer duration has more rounds of colours, not slower ones. */
function buildFlowEvents({ delayOf, maxDelay, round, stepMs, fade }, dur = 2000) {
    const rounds = Math.max(1, Math.round((dur / stepMs - maxDelay) / round.length));
    const steps = rounds * round.length;
    const step = dur / (steps + maxDelay);
    const events = [];
    for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
            const delay = delayOf(x, y);
            for (let i = 0; i < steps; i++) {
                const { color, level = 'full' } = round[i % round.length];
                events.push({
                    p: [x, y],
                    time: (delay + i) * step,
                    dur: (steps - i) * step, // to the end: the next colour takes over, with no gap between them
                    mode: 'steady',
                    color,
                    level: fade ? ['full', 'medium', 'low'][Math.floor(i * 3 / steps)] : level
                });
            }
        }
    }
    return events;
}

/** The corners of the grid, as [x, y] of the pad in it. */
const CORNERS = { top_left: [0, 0], top_right: [7, 0], bottom_left: [0, 7], bottom_right: [7, 7] };
/** Ms a square spends on each of the two stops before its corner, unless a short duration needs it faster. */
const CORNER_STEP_MS = 27;

/**
 * A 2x2 square leaves the centre for a corner and stays there until the end;
 * on the way the pad pointing at the corner is off.
 * @param {[number, number]} corner - One of CORNERS.
 * @param {number} [dur=500]
 */
export function buildCornerEvents([cornerX, cornerY], dur = 500) {
    const step = Math.min(CORNER_STEP_MS, dur / 4);
    return [2, 1, 0].flatMap((fromCorner, i) => {
        const time = i * step;
        const lastStop = fromCorner === 0;
        return [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([dx, dy]) => lastStop || dx + dy > 0).map(([dx, dy]) => ({
            p: [Math.abs(cornerX - fromCorner - dx), Math.abs(cornerY - fromCorner - dy)],
            time,
            dur: lastStop ? dur - time : step,
            mode: 'instant'
        }));
    });
}

/** The buttons `distance` away from (x, y) along its row and column, also those around the grid. */
const crossArms = (x, y, distance) => [[x + distance, y], [x - distance, y], [x, y + distance], [x, y - distance]]
    .filter(p => isLightPosition(...p));

/** The pressed pad and the ones next to it along its row and column: a small cross. */
const plusPads = (x, y) => [[x, y], ...crossArms(x, y, 1).filter(([px, py]) => px >= 0 && px < 8 && py >= 0 && py < 8)];

/** A small cross on the pressed pad, lit for the whole duration. */
export function buildPlusEvents(x, y, dur = 500) {
    return plusPads(x, y).map(p => ({ p, time: 0, dur, mode: 'instant' }));
}

/** The colours of a neon short cross: the pad, the buttons next to it, the ones after. */
const NEON = ['cyan', 'magenta', 'yellow'];

/**
 * Short cross: the pad, then the buttons next to it, then the ones after them,
 * also those around the grid. Each stays lit for two of the four steps.
 * @param {number} x
 * @param {number} y
 * @param {number} [dur=110]
 * @param {string[]} [colors] - One per distance from the pad (default: the animation's own).
 */
export function buildShortCrossEvents(x, y, dur = 110, colors = []) {
    const step = dur / 4;
    return [[[x, y]], crossArms(x, y, 1), crossArms(x, y, 2)].flatMap((buttons, i) =>
        buttons.map(p => ({ p, time: i * step, dur: step * 2, mode: 'instant', color: colors[i] })));
}

/** Steps a half cross lasts: seven moves to cross the grid, plus the two steps a pad stays lit. */
const HALF_CROSS_STEPS = 9;

/**
 * Two lights that leave pad (x, y) together, one along its row and one along
 * its column, each towards the farther edge of the grid, where it stops. Full
 * brightness: every pad stays lit for two steps, so each light is two pads long.
 * @param {number} x
 * @param {number} y
 * @param {number} [dur]
 * @returns {Array<{ p: [number, number], time: number, dur: number, mode: string }>}
 */
export function buildHalfCrossEvents(x, y, dur) {
    const stepDelay = dur ? dur / HALF_CROSS_STEPS : 45;
    const light = (p, step) => ({ p, time: step * stepDelay, dur: stepDelay * 2, mode: 'instant' });
    const awayFromEdge = n => (n < 4 ? 1 : -1);
    const events = [light([x, y], 0)];
    for (let step = 1; step < 8; step++) {
        const tx = x + awayFromEdge(x) * step;
        const ty = y + awayFromEdge(y) * step;
        if (tx >= 0 && tx < 8) events.push(light([tx, y], step));
        if (ty >= 0 && ty < 8) events.push(light([x, ty], step));
    }
    return events;
}

/**
 * Flash cross: the pressed pad flashes white and, in the middle third, the four
 * buttons next to it flash too, also those around the grid.
 * @returns {Array<{ p: [number, number], time: number, dur: number, mode: string, color?: string }>}
 */
export function buildFlashCrossEvents(x, y, dur = 100) {
    return [
        { p: [x, y], time: 0, dur, mode: 'instant', color: 'white' },
        ...crossArms(x, y, 1).map(p => ({ p, time: dur / 3, dur: dur / 3, mode: 'instant' }))
    ];
}

/** Lights registered directly from their events: `build(x, y, dur)`. */
const EVENT_BUILDERS = {
    half_cross: buildHalfCrossEvents,
    cross_short: buildShortCrossEvents,
    flash_cross: buildFlashCrossEvents,
    plus: buildPlusEvents,
    mirror: buildMirrorEvents,
    center_square: (_x, _y, dur) => buildCenterSquareEvents(dur),
    rings: (_x, _y, dur) => buildRingsEvents(dur),
    double_sweep: (_x, _y, dur) => buildDoubleSweepEvents(dur),
    square_wave: (_x, _y, dur) => buildSquareWaveEvents(dur),
    square_wave_reverse: (_x, _y, dur) => buildSquareWaveReverseEvents(dur),
    // square_frame_2x2 in the middle, then 4x4, 6x6 and 8x8 around it
    ...Object.fromEntries(SQUARE_RINGS.map((pads, i) =>
        [`square_frame_${2 * i + 2}x${2 * i + 2}`, (_x, _y, dur) => buildSquareFrameEvents(pads, dur)])),
    ...Object.fromEntries(Object.entries(CORNERS).map(([name, corner]) =>
        [`corner_${name}`, (_x, _y, dur) => buildCornerEvents(corner, dur)]))
};

const ROTATE_DIRECTIONS = {
    'cw_right': (tx, ty, x, y) => Math.atan2(ty - y, tx - x),
    'ccw_right': (tx, ty, x, y) => -Math.atan2(ty - y, tx - x),
    'cw_bottom': (tx, ty, x, y) => Math.atan2(ty - y, tx - x) - Math.PI / 2,
    'ccw_bottom': (tx, ty, x, y) => -(Math.atan2(ty - y, tx - x) - Math.PI / 2),
    'cw_left': (tx, ty, x, y) => Math.atan2(ty - y, tx - x) - Math.PI,
    'ccw_left': (tx, ty, x, y) => -(Math.atan2(ty - y, tx - x) - Math.PI),
    'cw_top': (tx, ty, x, y) => Math.atan2(ty - y, tx - x) - 3 * Math.PI / 2,
    'ccw_top': (tx, ty, x, y) => -(Math.atan2(ty - y, tx - x) - 3 * Math.PI / 2)
};

export function buildRotateEvents(angleFn, dur) {
    const centerX = 3.5;
    const centerY = 3.5;
    const stepDelay = dur ? dur / 12 : 60;
    const fadeDuration = dur ? stepDelay * 2 : 140;
    const events = [];
    for (let targetY = 0; targetY < 8; targetY++) {
        for (let targetX = 0; targetX < 8; targetX++) {
            let angle = angleFn(targetX, targetY, centerX, centerY);
            if (angle < 0) angle += 2 * Math.PI;
            events.push({ p: [targetX, targetY], time: angle * (6 * stepDelay / Math.PI), dur: fadeDuration });
        }
    }
    return events;
}

export function buildSpiralEvents(dur) {
    const stepDelay = dur ? dur / 64 : 20;
    const fadeDuration = dur ? stepDelay * 4 : 140;
    const events = [];
    let left = 0, top = 0, right = 7, bottom = 7;
    let time = 0;
    while (left <= right && top <= bottom) {
        for (let i = left; i <= right; i++) events.push({ p: [i, top], time: time++ * stepDelay, dur: fadeDuration });
        top++;
        for (let i = top; i <= bottom; i++) events.push({ p: [right, i], time: time++ * stepDelay, dur: fadeDuration });
        right--;
        if (top <= bottom) {
            for (let i = right; i >= left; i--) events.push({ p: [i, bottom], time: time++ * stepDelay, dur: fadeDuration });
            bottom--;
        }
        if (left <= right) {
            for (let i = bottom; i >= top; i--) events.push({ p: [left, i], time: time++ * stepDelay, dur: fadeDuration });
            left++;
        }
    }
    return events;
}

const GEOMETRIC_HOLD_GENERATORS = {
    cross_hold: (x, y) => {
        const points = [[x, y]];
        for (let dist = 1; dist < 8; dist++) {
            for (const [px, py] of [[x + dist, y], [x - dist, y], [x, y + dist], [x, y - dist]]) {
                if (px >= 0 && px < 8 && py >= 0 && py < 8) points.push([px, py]);
            }
        }
        return points;
    },
    x_hold: (x, y) => {
        const points = [];
        for (let i = -7; i <= 7; i++) {
            for (const [px, py] of [[x + i, y + i], [x + i, y - i]]) {
                if (px >= 0 && px < 8 && py >= 0 && py < 8) points.push([px, py]);
            }
        }
        return points;
    },
    plus_hold: plusPads,
    square_hold: (x, y) => {
        const points = [];
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const tx = x + dx, ty = y + dy;
                if (tx >= 0 && tx < 8 && ty >= 0 && ty < 8) points.push([tx, ty]);
            }
        }
        return points;
    },
    row_hold: (_x, y) => {
        const points = [];
        for (let tx = 0; tx < 8; tx++) points.push([tx, y]);
        return points;
    },
    col_hold: (x, _y) => {
        const points = [];
        for (let ty = 0; ty < 8; ty++) points.push([x, ty]);
        return points;
    }
};

/** Fast blink of the held lines: ms from one flash to the next, and ms a flash lasts. */
const BLINK_MS = 67;
const BLINK_ON_MS = 22;

/** Some pads blink together, fast like a strobe, until stopped. */
class BlinkAnimation {
    constructor(colorName, points) {
        this.colorName = colorName;
        this.points = points;
        this.startTime = performance.now();
        this.step = -1;
        this.stopped = false;
    }

    update(now) {
        if (this.stopped) return true;
        const current = Math.floor((now - this.startTime) / BLINK_MS);
        if (current > this.step) {
            this.step = current;
            this.points.forEach(p => fader.add(p, this.colorName, BLINK_ON_MS, 'instant'));
        }
        return false;
    }

    stop() {
        if (this.stopped) return;
        this.stopped = true;
        this.points.forEach(p => fader.add(p, 'off', 0, 'instant'));
    }
}

export function register(animations, colors) {
    Object.entries(FLOWS).forEach(([name, flow]) => {
        animations[name] = {
            on: (_x, _y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(null, duration, dur => buildFlowEvents(flow, dur)));
            },
            type: 'fixed',
            swatchColors: RAINBOW
        };
    });

    animations['cross_short_neon'] = {
        on: (x, y, duration) => {
            activeAnimations.add(new PrecomputedAnimation(null, duration, dur => buildShortCrossEvents(x, y, dur, NEON)));
        },
        type: 'fixed',
        swatchColors: NEON
    };

    colors.forEach(colorName => {
        // EXPLODE: Outward square expansion
        animations[`explode_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 8 : 70;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildSquareExpansionEvents(x, y, stepDelay, fadeDuration, false);
                }));
            },
            type: 'fixed'
        };

        // IMPLODE: Inward square contraction
        animations[`implode_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 8 : 70;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildSquareExpansionEvents(x, y, stepDelay, fadeDuration, true);
                }));
            },
            type: 'fixed'
        };

        // CROSS: Expanding cross
        animations[`cross_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 8 : 70;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildCrossEvents(x, y, stepDelay, fadeDuration);
                }));
            },
            type: 'fixed'
        };

        // CROSS_REVERSE: Contracting cross
        animations[`cross_reverse_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const maxDist = Math.max(x, 7 - x, y, 7 - y);
                    const stepDelay = dur ? dur / (maxDist + 1) : 70;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildReverseCrossEvents(x, y, stepDelay, fadeDuration);
                }));
            },
            type: 'fixed'
        };

        // Lights registered directly from their events
        Object.entries(EVENT_BUILDERS).forEach(([name, build]) => {
            animations[`${name}_${colorName}`] = {
                on: (x, y, duration) => {
                    activeAnimations.add(new PrecomputedAnimation(colorName, duration, dur => build(x, y, dur)));
                },
                type: 'fixed'
            };
        });

        // Momentary shape holds: cross_hold, x_hold, plus_hold, square_hold, row_hold, col_hold
        Object.entries(GEOMETRIC_HOLD_GENERATORS).forEach(([name, getPoints]) => {
            animations[`${name}_${colorName}`] = createMomentaryHold(colorName, getPoints);
        });

        // The same row and column, blinking
        ['row', 'col'].forEach(line => {
            const getPoints = GEOMETRIC_HOLD_GENERATORS[`${line}_hold`];
            animations[`${line}_blink_hold_${colorName}`] = createHeldAnimation((x, y) => new BlinkAnimation(colorName, getPoints(x, y)));
        });

        // WAVE: Expanding circle/diamond
        animations[`wave_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 10 : 60;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildWaveEvents({ x, y, stepDelay, fadeDuration });
                }));
            },
            type: 'fixed'
        };

        // WAVE_REVERSE
        animations[`wave_reverse_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const maxDistance = maxCornerDistance(x, y);
                    const stepDelay = dur ? dur / (maxDistance || 1) : 60;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildWaveEvents({ x, y, stepDelay, fadeDuration, reverse: true, maxDistance });
                }));
            },
            type: 'fixed'
        };

        // WAVE_CENTER
        animations[`wave_center_${colorName}`] = {
            on: (_x, _y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 5 : 60;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildWaveEvents({ x: 3.5, y: 3.5, stepDelay, fadeDuration });
                }));
            },
            type: 'fixed'
        };

        // WAVE_CENTER_REVERSE
        animations[`wave_center_reverse_${colorName}`] = {
            on: (_x, _y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    const stepDelay = dur ? dur / 5 : 60;
                    const fadeDuration = dur ? stepDelay * 2 : 140;
                    return buildWaveEvents({ x: 3.5, y: 3.5, stepDelay, fadeDuration, reverse: true, maxDistance: 5 });
                }));
            },
            type: 'fixed'
        };

        // ROTATE (8 directions)
        Object.entries(ROTATE_DIRECTIONS).forEach(([dirName, angleFn]) => {
            animations[`rotate_${dirName}_${colorName}`] = {
                on: (_x, _y, duration) => {
                    activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                        return buildRotateEvents(angleFn, dur);
                    }));
                },
                type: 'fixed'
            };
        });

        // SPIRAL
        animations[`spiral_${colorName}`] = {
            on: (_x, _y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    return buildSpiralEvents(dur);
                }));
            },
            type: 'fixed'
        };

        // Aliases
        animations[`rotate_cw_${colorName}`] = animations[`rotate_cw_left_${colorName}`];
        animations[`rotate_ccw_${colorName}`] = animations[`rotate_ccw_left_${colorName}`];
    });
}
