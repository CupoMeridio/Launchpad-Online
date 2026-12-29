import { fader, activeAnimations } from '../animationEngine.js';
import { PrecomputedAnimation, createMomentaryHold, pickRandom } from '../animationClasses.js';
import { LEGACY_COLOR_FALLBACKS } from '../constants.js';

/** Colours of hold_random: clearly different from each other, so no amber next to orange. */
const RANDOM_HOLD_COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'white'];

let lastRandomColor = null;

/** The colour a red/green Launchpad shows in place of `color`. */
const legacyColor = color => LEGACY_COLOR_FALLBACKS[color] ?? color;

/** A random colour that differs from the one before on every Launchpad, so that each press shows a change. */
function nextRandomColor() {
    lastRandomColor = pickRandom(RANDOM_HOLD_COLORS.filter(color => legacyColor(color) !== legacyColor(lastRandomColor)));
    return lastRandomColor;
}

/**
 * The colour cool_down shows between white and its own: a neighbouring hue.
 * Colours not listed go straight from white to themselves.
 */
const COOL_DOWN_HUES = {
    red: 'orange',
    orange: 'amber',
    amber: 'yellow',
    lime: 'yellow',
    green: 'yellow',
    turquoise: 'cyan',
    sky: 'cyan',
    blue: 'cyan',
    purple: 'magenta',
    magenta: 'pink',
    pink: 'magenta'
};

/**
 * The pad flashes white, then cools down to `color` through a neighbouring hue, and ends dim.
 * @param {number} x
 * @param {number} y
 * @param {string} color
 * @param {number} [dur] - In ms.
 */
export function buildCoolDownEvents(x, y, color, dur = 315) {
    const step = dur / 7;
    const light = (from, steps, stepColor, level = 'full') =>
        ({ p: [x, y], time: from * step, dur: steps * step, mode: 'steady', color: stepColor, level });
    return [
        light(0, 1, 'white'),
        light(1, 3, COOL_DOWN_HUES[color] ?? color),
        light(4, 2, color),
        light(6, 1, color, 'low')
    ];
}

export function register(animations, colors) {
    colors.forEach(colorName => {
        // BASIC FADE
        animations[`fade_${colorName}`] = {
            on: (x, y, duration) => fader.add([x, y], colorName, duration),
            type: 'fixed'
        };

        // STAY: The pressed pad at full brightness for the whole duration, released or not
        animations[`stay_${colorName}`] = {
            on: (x, y, duration) => fader.add([x, y], colorName, duration, 'instant'),
            type: 'fixed'
        };

        // STAY DIM: The same, at low brightness
        animations[`stay_dim_${colorName}`] = {
            on: (x, y, duration) => fader.add([x, y], colorName, duration, 'steady', { level: 'low' }),
            type: 'fixed'
        };

        // COOL DOWN: The pressed pad flashes white, then cools down to the colour
        animations[`cool_down_${colorName}`] = {
            on: (x, y, duration) => activeAnimations.add(
                new PrecomputedAnimation(null, duration, dur => buildCoolDownEvents(x, y, colorName, dur))),
            type: 'fixed'
        };

        // HOLD (Momentary version of fade)
        animations[`hold_${colorName}`] = createMomentaryHold(colorName, (x, y) => [[x, y]]);
    });

    // HOLD RANDOM: The pressed pad while held, in a new colour at every press
    animations['hold_random'] = {
        on: (x, y) => fader.add([x, y], nextRandomColor(), 999999, 'instant'),
        off: (x, y) => fader.add([x, y], 'off', 0, 'instant'),
        type: 'momentary',
        swatchColors: RANDOM_HOLD_COLORS
    };
}

