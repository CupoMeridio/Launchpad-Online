import { fader } from '../animationEngine.js';
import { createMomentaryHold, pickRandom } from '../animationClasses.js';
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

