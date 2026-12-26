/**
 * DIRECTIONAL ANIMATIONS (js/animations/directional.js)
 * 
 * Provides directional sweeps: rain, arrows, bounces, scanlines, and quick runs
 * whose last pads stay lit (edge runners, beams, curtains...).
 */

import { activeAnimations } from '../animationEngine.js';
import { PrecomputedAnimation } from '../animationClasses.js';

// Rain: single-line sweeps in 4 cardinal directions from the pressed pad
export const RAIN_VECTORS = {
    rain_down:  [0, 1],
    rain_up:    [0, -1],
    rain_left:  [-1, 0],
    rain_right: [1, 0]
};

/**
 * Builds the events of a single-line sweep from (x, y) along (dx, dy), stopping
 * at the grid edge.
 * @param {object} options
 * @param {number} options.x - Start column.
 * @param {number} options.y - Start row.
 * @param {number} options.dx - Column step (-1, 0, 1).
 * @param {number} options.dy - Row step (-1, 0, 1).
 * @param {number} options.stepDelay - Delay between consecutive cells.
 * @param {number} options.fadeDuration - Fade duration per cell.
 * @returns {Array<{ p: [number, number], time: number, dur: number }>}
 */
export function buildRainEvents({ x, y, dx, dy, stepDelay, fadeDuration }) {
    const events = [];
    for (let step = 0; step < 8; step++) {
        const tx = x + dx * step;
        const ty = y + dy * step;
        if (tx >= 0 && tx < 8 && ty >= 0 && ty < 8) {
            events.push({ p: [tx, ty], time: step * stepDelay, dur: fadeDuration });
        } else {
            break;
        }
    }
    return events;
}

// Arrows: directional wedges along cardinal and diagonal axes
const ARROW_CONFIGS = {
    arrow_up: { dx: 0, dy: -1 },
    arrow_down: { dx: 0, dy: 1 },
    arrow_left: { dx: -1, dy: 0 },
    arrow_right: { dx: 1, dy: 0 },
    arrow_up_left: { dx: -1, dy: -1 },
    arrow_up_right: { dx: 1, dy: -1 },
    arrow_down_left: { dx: -1, dy: 1 },
    arrow_down_right: { dx: 1, dy: 1 }
};

export function buildArrowEvents(config, dur) {
    const stepDelay = dur ? dur / 13 : 55;
    const fadeDuration = dur ? stepDelay * 4.5 : 400;
    const events = [];

    for (let step = 0; step < 15; step++) {
        const time = step * stepDelay;
        let pointsFound = false;

        for (let ty = 0; ty < 8; ty++) {
            for (let tx = 0; tx < 8; tx++) {
                let d;
                if (config.dx === 0) {
                    const dist_y = config.dy > 0 ? ty : 7 - ty;
                    d = dist_y + Math.abs(tx - 3.5) - 0.5;
                } else if (config.dy === 0) {
                    const dist_x = config.dx > 0 ? tx : 7 - tx;
                    d = dist_x + Math.abs(ty - 3.5) - 0.5;
                } else {
                    const dist_x = config.dx > 0 ? tx : 7 - tx;
                    const dist_y = config.dy > 0 ? ty : 7 - ty;
                    d = (dist_x + dist_y) + Math.abs(dist_x - dist_y) * 0.5;
                }

                if (Math.abs(d - step) < 0.6) {
                    events.push({ p: [tx, ty], time, dur: fadeDuration });
                    pointsFound = true;
                }
            }
        }
        if (step > 12 && !pointsFound) break;
    }
    return events;
}

export function buildBounceEvents(x, y, dur) {
    const stepDelay = dur ? dur / 18 : 50;
    const fadeDuration = dur ? stepDelay * 2 : 140;
    const events = [];
    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    directions.forEach(([dx, dy]) => {
        for (let step = 0; step < 8; step++) {
            const tx = x + dx * step;
            const ty = y + dy * step;
            if (tx >= 0 && tx < 8 && ty >= 0 && ty < 8) {
                events.push({ p: [tx, ty], time: step * stepDelay, dur: fadeDuration });
            } else {
                const lastValidStep = step - 1;
                for (let bStep = 1; bStep <= lastValidStep; bStep++) {
                    const bx = x + dx * (lastValidStep - bStep);
                    const by = y + dy * (lastValidStep - bStep);
                    events.push({ p: [bx, by], time: (step + bStep) * stepDelay, dur: fadeDuration });
                }
                break;
            }
        }
    });
    return events;
}

// Scanlines: sweeps across columns or rows (standard, reverse, bounce, bounce_reverse)
const SCANLINE_PATTERNS = {
    '':                { steps: [0, 1, 2, 3, 4, 5, 6, 7], divisor: 8, defaultDelay: 100 },
    '_reverse':        { steps: [7, 6, 5, 4, 3, 2, 1, 0], divisor: 8, defaultDelay: 100 },
    '_bounce':         { steps: [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 0], divisor: 16, defaultDelay: 50 },
    '_bounce_reverse': { steps: [7, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 6, 7], divisor: 16, defaultDelay: 50 }
};

export function buildScanlineEvents(axis, patternKey, dur) {
    const pattern = SCANLINE_PATTERNS[patternKey];
    const stepDelay = dur ? dur / pattern.divisor : pattern.defaultDelay;
    const fadeDuration = dur ? stepDelay * 2 : 140;
    const events = [];

    pattern.steps.forEach((coord, stepIdx) => {
        const time = stepIdx * stepDelay;
        for (let i = 0; i < 8; i++) {
            const p = axis === 'v' ? [coord, i] : [i, coord];
            events.push({ p, time, dur: fadeDuration });
        }
    });
    return events;
}

/** Pads of row (or column) `n`, from one edge to the other. */
const row = n => Array.from({ length: 8 }, (_, i) => [i, n]);
const column = n => Array.from({ length: 8 }, (_, i) => [n, i]);
/** The diagonals, from the top left and from the bottom left corner. */
const DIAGONAL_DOWN = Array.from({ length: 8 }, (_, i) => [i, i]);
const DIAGONAL_UP = Array.from({ length: 8 }, (_, i) => [i, 7 - i]);
const ALL_LINES = [0, 1, 2, 3, 4, 5, 6, 7];
/** The four pads from the edge where the line starts to the centre. */
const toCentre = line => line.slice(0, 4);
const reversed = line => [...line].reverse();
/** Both halves of a line, each from its edge to the centre. */
const halves = line => [toCentre(line), toCentre(reversed(line))];
/** A row of the triangle between the centre and an edge, `depth` rows from that edge: null outside it. */
const triangleRow = (y, depth) => row(y).map(p => (p[0] >= depth && p[0] <= 7 - depth ? p : null));

/** The lines a beam follows to the centre, by the edge or corner it comes from. */
const BEAM_LINES = {
    // Two pads side by side, from the middle of an edge
    top: [column(3), column(4)].map(toCentre),
    bottom: [column(3), column(4)].map(reversed).map(toCentre),
    left: [row(3), row(4)].map(toCentre),
    right: [row(3), row(4)].map(reversed).map(toCentre),
    // One pad, from a corner
    top_left: [toCentre(DIAGONAL_DOWN)],
    top_right: [toCentre(reversed(DIAGONAL_UP))],
    bottom_left: [toCentre(DIAGONAL_UP)],
    bottom_right: [toCentre(reversed(DIAGONAL_DOWN))]
};

/** A run for each beam: with all four pads held the whole trail stays lit, with one only its end. */
const beams = (prefix, held) => Object.fromEntries(
    Object.entries(BEAM_LINES).map(([from, lines]) => [`${prefix}_${from}`, { lines, held }])
);

/**
 * Quick runs whose last pads stay lit. Each has the lines its lights follow
 * together, and how many pads at the end of each line stay lit (one if not
 * given); the `_reverse` variant follows the lines backwards.
 */
const RUNS = {
    // Two lights on opposite edges, in opposite directions
    edge_runners_h: { lines: [reversed(row(0)), row(7)] },
    edge_runners_v: { lines: [column(0), reversed(column(7))] },
    ...beams('beam', 1),
    ...beams('beam_fill', 4),
    // One light across the whole grid
    diagonal_runner_down: { lines: [DIAGONAL_DOWN], held: 4 },
    diagonal_runner_up: { lines: [DIAGONAL_UP], held: 4 },
    // Two full rows (or columns), from the edges to the centre
    curtain_h: { lines: ALL_LINES.flatMap(x => halves(column(x))) },
    curtain_v: { lines: ALL_LINES.flatMap(y => halves(row(y))) },
    // A column that sweeps the triangle between an edge and the centre
    triangle_sweep_top: { lines: [0, 1, 2, 3].map(depth => triangleRow(depth, depth)) },
    triangle_sweep_bottom: { lines: [0, 1, 2, 3].map(depth => triangleRow(7 - depth, depth)) }
};

/** Ms between two pads of a run, unless a short duration needs it faster. */
const RUN_STEP_MS = 25;

/**
 * Lights that run along their lines together, two pads long, at a constant
 * speed; the last pads of each line then stay lit until the end.
 * @param {Array<Array<[number, number]|null>>} lines - Lines of the same length; null: no pad at that step.
 * @param {number} [dur=600] - Run and final pause together, in ms.
 * @param {number} [held=1] - How many pads at the end of each line stay lit.
 * @returns {Array<{ p: [number, number], time: number, dur: number, mode: string }>}
 */
export function buildHeldRunEvents(lines, dur = 600, held = 1) {
    const stepDelay = Math.min(RUN_STEP_MS, dur / (lines[0].length + 1));
    return lines.flatMap(line => {
        const last = line.findLastIndex(p => p !== null);
        return line.flatMap((p, i) => {
            if (p === null) return [];
            const time = i * stepDelay;
            return [{ p, time, dur: i > last - held ? dur - time : stepDelay * 2, mode: 'instant' }];
        });
    });
}

/** Ms between two pads of a row fill, unless a short duration needs it faster. */
const ROW_FILL_STEP_MS = 15;
/** The colours a rainbow row fill goes through; the last one stays. */
const ROW_FILL_RAINBOW = ['red', 'orange', 'yellow', 'green', 'blue'];

/**
 * The row of pad (x, y) fills from the pad outwards and stays lit until the end.
 * @param {number} x
 * @param {number} y
 * @param {number} [dur=600] - Fill and final pause together, in ms.
 * @param {string[]} [colors] - Colours each pad goes through, one per step (default: the animation's own).
 * @returns {Array<{ p: [number, number], time: number, dur: number, mode: string, color?: string }>}
 */
export function buildRowFillEvents(x, y, dur = 600, colors = [undefined]) {
    const stepDelay = Math.min(ROW_FILL_STEP_MS, dur / (8 + colors.length));
    return row(y).flatMap(p => colors.map((color, i) => {
        const time = (Math.abs(p[0] - x) + i) * stepDelay;
        // Each colour lasts to the end: the next one takes over, with no gap between them.
        return { p, time, dur: dur - time, mode: 'instant', color };
    }));
}

/** The row fill of one colour or, without `colorName`, of the `colors` given. */
const rowFill = (colorName, colors) => ({
    on: (x, y, duration) => {
        activeAnimations.add(new PrecomputedAnimation(colorName, duration, dur => buildRowFillEvents(x, y, dur, colors)));
    },
    type: 'fixed'
});

export function register(animations, colors) {
    animations['row_fill_rainbow'] = { ...rowFill(null, ROW_FILL_RAINBOW), swatchColors: ROW_FILL_RAINBOW };

    colors.forEach(colorName => {
        // Rain animations (down, up, left, right)
        Object.entries(RAIN_VECTORS).forEach(([name, [dx, dy]]) => {
            animations[`${name}_${colorName}`] = {
                on: (x, y, duration) => {
                    activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                        const stepDelay = dur ? dur / 9 : 80;
                        const fadeDuration = dur ? stepDelay * 2 : 140;
                        return buildRainEvents({ x, y, dx, dy, stepDelay, fadeDuration });
                    }));
                },
                type: 'fixed'
            };
        });

        // Arrow animations (8 directions)
        Object.entries(ARROW_CONFIGS).forEach(([arrowName, config]) => {
            animations[`${arrowName}_${colorName}`] = {
                on: (_x, _y, duration) => {
                    activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                        return buildArrowEvents(config, dur);
                    }));
                },
                type: 'fixed'
            };
        });

        // Runs (edge runners, beams, curtains...), both ways
        Object.entries(RUNS).forEach(([name, { lines, held }]) => {
            [[name, lines], [`${name}_reverse`, lines.map(reversed)]].forEach(([key, path]) => {
                animations[`${key}_${colorName}`] = {
                    on: (_x, _y, duration) => {
                        activeAnimations.add(new PrecomputedAnimation(colorName, duration, dur => buildHeldRunEvents(path, dur, held)));
                    },
                    type: 'fixed'
                };
            });
        });

        // The pressed row, filled from the pad
        animations[`row_fill_${colorName}`] = rowFill(colorName);

        // Bounce animation
        animations[`bounce_${colorName}`] = {
            on: (x, y, duration) => {
                activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                    return buildBounceEvents(x, y, dur);
                }));
            },
            type: 'fixed'
        };

        // Scanlines: v, v_reverse, v_bounce, v_bounce_reverse, h, h_reverse, h_bounce, h_bounce_reverse
        ['v', 'h'].forEach(axis => {
            Object.keys(SCANLINE_PATTERNS).forEach(patternKey => {
                animations[`scanline_${axis}${patternKey}_${colorName}`] = {
                    on: (_x, _y, duration) => {
                        activeAnimations.add(new PrecomputedAnimation(colorName, duration, (dur) => {
                            return buildScanlineEvents(axis, patternKey, dur);
                        }));
                    },
                    type: 'fixed'
                };
            });
        });
    });
}
