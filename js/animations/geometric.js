/**
 * GEOMETRIC ANIMATIONS (js/animations/geometric.js)
 * 
 * Provides geometric patterns: explosions, crosses, waves, rotations, spirals,
 * and momentary shape holds.
 */

import { activeAnimations } from '../animationEngine.js';
import {
    PrecomputedAnimation,
    maxCornerDistance,
    buildCrossEvents,
    buildReverseCrossEvents,
    buildWaveEvents,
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

/** Ms of one beat of the pulsing square, and when each brightness level starts within it (0-1). */
const PULSE_BEAT_MS = 1000;
const PULSE_LEVELS = [[0, 'full'], [0.35, 'medium'], [0.5, 'low'], [0.85, 'medium']];

/** The square in the middle of the grid dims and brightens again, once per beat; a shorter duration has one quicker beat. */
export function buildCenterPulseEvents(dur = PULSE_BEAT_MS) {
    const beat = Math.min(PULSE_BEAT_MS, dur);
    const events = [];
    for (let start = 0; start < dur; start += beat) {
        PULSE_LEVELS.forEach(([at, level]) => {
            const time = start + at * beat;
            // Each level lasts to the end: the next one takes over, with no gap between them.
            if (time < dur) CENTER_SQUARE.forEach(p => events.push({ p, time, dur: dur - time, mode: 'steady', level }));
        });
    }
    return events;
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

/** Lights registered directly from their events: `build(x, y, dur)`. */
const EVENT_BUILDERS = {
    half_cross: buildHalfCrossEvents,
    mirror: buildMirrorEvents,
    center_square: (_x, _y, dur) => buildCenterSquareEvents(dur),
    center_pulse: (_x, _y, dur) => buildCenterPulseEvents(dur)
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

export function register(animations, colors) {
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

        // Half cross, mirror, center square, center pulse
        Object.entries(EVENT_BUILDERS).forEach(([name, build]) => {
            animations[`${name}_${colorName}`] = {
                on: (x, y, duration) => {
                    activeAnimations.add(new PrecomputedAnimation(colorName, duration, dur => build(x, y, dur)));
                },
                type: 'fixed'
            };
        });

        // Momentary shape holds: cross_hold, x_hold, square_hold, row_hold, col_hold
        Object.entries(GEOMETRIC_HOLD_GENERATORS).forEach(([name, getPoints]) => {
            animations[`${name}_${colorName}`] = createMomentaryHold(colorName, getPoints);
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
