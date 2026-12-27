/**
 * WEB INTERFACE MODULE (webInterface.js)
 * 
 * Handles all visual updates for the digital Launchpad in the web UI.
 */

import { LAUNCHPAD_COLS, LAUNCHPAD_ROWS, LEGACY_COLOR_FALLBACKS } from './constants.js';
import { getActiveDeviceProfile } from './physicalInterface.js';

/**
 * Map Launchpad hardware colors to pure saturated hues for the web UI.
 * Intensity/dimming is applied by the emissive --led-level layer in CSS,
 * so every color exposes a single `baseColor` hue.
 */
export const webColorMap = {
    'red': { baseColor: 'hsl(0, 100%, 50%)' },
    'green': { baseColor: 'hsl(120, 100%, 50%)' },
    'amber': { baseColor: 'hsl(45, 100%, 50%)' },
    'yellow': { baseColor: 'hsl(60, 100%, 50%)' },
    'lime': { baseColor: 'hsl(80, 100%, 50%)' },
    'orange': { baseColor: 'hsl(30, 100%, 50%)' },
    // Modern RGB palette extensions
    'turquoise': { baseColor: 'hsl(165, 100%, 50%)' },
    'cyan': { baseColor: 'hsl(180, 100%, 50%)' },
    'sky': { baseColor: 'hsl(200, 100%, 50%)' },
    'blue': { baseColor: 'hsl(228, 100%, 50%)' },
    'purple': { baseColor: 'hsl(270, 100%, 50%)' },
    'magenta': { baseColor: 'hsl(300, 100%, 50%)' },
    'pink': { baseColor: 'hsl(330, 100%, 50%)' },
    'white': { baseColor: 'hsl(0, 0%, 100%)' }
};

/**
 * Emissive levels applied through the --led-level CSS custom property.
 * Shared by the fade engine so numeric levels never drift from these names.
 */
export const LED_LEVELS = {
    full: 1.0,
    medium: 0.65,
    low: 0.35,
    off: 0
};

let cachedPads = null;
/** The buttons around the grid that have a light, by "x,y" (their `data-led`). */
let cachedSideButtons = null;
/** The model drawn on screen. launchpadView.js keeps it current (it cannot be imported from here: cycle). */
let renderedModel = 'classic';

/**
 * Tells the web UI which model is drawn ('classic', 'mk3', 'pro', 'pro-mk3').
 * @param {string} model
 */
export function setWebModel(model) {
    renderedModel = model;
}

/**
 * Whether lights must be shown in the Legacy bicolour palette: a Legacy
 * Launchpad is connected or, with no Launchpad, the Classic model is drawn.
 * @returns {boolean}
 */
export function isLegacyModeActive() {
    const profile = getActiveDeviceProfile();
    if (profile) return profile.type === 'legacy';
    return renderedModel === 'classic';
}

/**
 * Resolves the effective color name, taking into account hardware/skin bicolore limitations.
 * On legacy Launchpads (Classic), RGB colors map to the closest physical LED:
 * see LEGACY_COLOR_FALLBACKS.
 * @param {string} colorName
 * @returns {string}
 */
export function getEffectiveWebColorName(colorName) {
    if (!colorName || colorName === 'off') return 'off';
    if (isLegacyModeActive() && LEGACY_COLOR_FALLBACKS[colorName]) {
        return LEGACY_COLOR_FALLBACKS[colorName];
    }
    return colorName;
}

/**
 * Gets the webColorMap entry for a given color name, applying legacy fallback if active.
 * @param {string} colorName
 * @returns {{ baseColor: string } | null}
 */
export function getWebColor(colorName) {
    if (!colorName || colorName === 'off') return null;
    const effective = getEffectiveWebColorName(colorName);
    return webColorMap[effective] || webColorMap[colorName] || null;
}

/**
 * Clears the cached pad and button elements so that subsequent queries re-read
 * the DOM (the view is rebuilt when the model changes).
 */
export function invalidatePadCache() {
    cachedPads = null;
    cachedSideButtons = null;
}

/**
 * Initializes the pad cache for the web UI.
 */
function ensurePadCache() {
    if (!cachedPads || cachedPads.length === 0) {
        cachedPads = document.querySelectorAll('.grid-item');
    }
}

/**
 * Gets a specific pad element by index.
 * @param {number} index - The pad index (0-63).
 * @returns {Element|null} The pad DOM element or null.
 */
export function getPadElement(index) {
    ensurePadCache();
    if (index >= 0 && index < cachedPads.length) {
        return cachedPads[index];
    }
    return null;
}

/**
 * The element lit at a position: a grid pad, or a button around the grid
 * (see the button constants in constants.js) if the model on screen has one there.
 * @param {number} x
 * @param {number} y
 * @returns {Element|null}
 */
export function getLightElement(x, y) {
    if (x >= 0 && x < LAUNCHPAD_COLS && y >= 0 && y < LAUNCHPAD_ROWS) {
        return getPadElement(y * LAUNCHPAD_COLS + x);
    }
    if (!cachedSideButtons || cachedSideButtons.size === 0) {
        cachedSideButtons = new Map();
        document.querySelectorAll('#Launchpad [data-led]').forEach(button => {
            cachedSideButtons.set(button.dataset.led, button);
        });
    }
    return cachedSideButtons.get(`${x},${y}`) ?? null;
}

/**
 * Sets color on the digital (web) launchpad.
 * @param {string} color - CSS color or 'off'.
 * @param {number[]} p - [x, y] coordinates.
 * @param {number|string} [level] - Emission level, either a 0..1 number or an LED_LEVELS name.
 */
export function setWebColor(color, p, level = 1.0) {
    const pad = getLightElement(p[0], p[1]);
    if (!pad) return;

    const numericLevel = typeof level === 'number'
        ? Math.max(0, Math.min(1, level))
        : (LED_LEVELS[level] ?? 1.0);

    // 'off' and a zero level both clear the emissive layer.
    if (color === 'off' || numericLevel <= 0) {
        pad.style.removeProperty('--led-color');
        pad.style.removeProperty('--led-level');
        delete pad.dataset.ledColor;
        pad.classList.remove('active');
        return;
    }

    const resolved = getWebColor(color);
    const effectiveCssColor = resolved ? resolved.baseColor : color;
    const isWhite = (getEffectiveWebColorName(color) === 'white');

    pad.style.setProperty('--led-color', effectiveCssColor);
    pad.style.setProperty('--led-level', String(numericLevel));

    if (isWhite) {
        pad.dataset.ledColor = 'white';
    } else {
        delete pad.dataset.ledColor;
    }
    pad.classList.add('active');
}

/**
 * Hides (or shows again) the states the buttons around the grid show on
 * screen: the active page and the lit arrows (see lights.setButtonStatesShown).
 * @param {boolean} hidden
 */
export function setButtonStatesHidden(hidden) {
    document.getElementById('Launchpad')?.classList.toggle('button-states-hidden', hidden);
}

/**
 * Updates the visual selection state of the side page buttons on the Launchpad.
 * @param {number} pageIndex
 */
export function updatePageButtonHighlight(pageIndex) {
    const sidePageButtons = document.querySelectorAll('#Launchpad .grid-item-menu[data-page]');
    sidePageButtons.forEach((btn, i) => {
        btn.classList.toggle('selected', i === pageIndex);
    });
}
