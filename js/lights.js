/**
 * LIGHTS MODULE (lights.js)
 * 
 * Orchestrator for light animations. This module provides the public API
 * to trigger and release animations, and runs the main animation loop.
 */

import { scheduler, fader, activeAnimations } from './animationEngine.js';
import { flushPhysicalColors } from './physicalInterface.js';
import { setButtonStatesHidden } from './webInterface.js';
import { LAUNCHPAD_COLS, LAUNCHPAD_ROWS, SIDE_BUTTON_POSITIONS } from './constants.js';

import { 
    animations, 
    createAnimationLibrary 
} from './animationLibrary.js';

import { TextAnimation, ScrollingTextAnimation } from './animationClasses.js';
import { resolveLightDuration } from './animationData.js';
import { getCustomAnimationDuration } from './customAnimations.js';

// The registry, for the Studio Creator's light pickers and preview.
export { animations };

/**
 * Light duration of a pad step, in seconds: the sound's length when the step
 * is synced to a sound it actually has; otherwise the custom animation's own
 * length, or the step's manual duration for built-in lights.
 * @param {{light: string|null, syncToSound: boolean, duration: number}} step
 * @param {number|null} soundDuration - Seconds, or 0/null without a sound.
 * @returns {number}
 */
export function resolveStepLightDuration(step, soundDuration) {
    const ownDuration = getCustomAnimationDuration(step.light) ?? step.duration;
    return resolveLightDuration(step.syncToSound, soundDuration, ownDuration);
}

/** The next frame requested by the loop; null while the loop is stopped. */
let animationFrameId = null;

/**
 * Main animation loop.
 */
function animationLoop(now) {
    // 1. Update Managers
    scheduler.update(now);
    fader.update(now);

    // 2. Update Active Animations (State-based)
    for (const anim of activeAnimations) {
        if (anim.update(now)) activeAnimations.delete(anim); // finished
    }

    // 3. Sync physical device (Batched update)
    flushPhysicalColors();

    animationFrameId = requestAnimationFrame(animationLoop);
}

/**
 * Pauses the animation loop (hidden tab, project loading, page unload).
 */
export function stopAnimationLoop() {
    if (animationFrameId === null) return;
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
}

/**
 * Stops every light at once ("stop all"): pending and running animations and
 * fades are dropped, the grid is turned off on screen and on the Launchpad,
 * and the buttons around it show their own state again (see setRestingLight).
 */
export function stopAllLights() {
    scheduler.clear();
    activeAnimations.clear();
    fader.clear();
    for (let y = 0; y < LAUNCHPAD_ROWS; y++) {
        for (let x = 0; x < LAUNCHPAD_COLS; x++) fader.rest([x, y]);
    }
    SIDE_BUTTON_POSITIONS.forEach(p => fader.rest(p));
    flushPhysicalColors(); // no Launchpad: does nothing
}

/**
 * Sets the colour a button around the grid shows on the Launchpad when no
 * light plays on it (e.g. the active page, the arrows that drive something).
 * A light playing on the button covers it; the button shows it again when the
 * light ends. The caller flushes (flushPhysicalColors).
 * @param {[number, number]} p
 * @param {string|null} colorName - Null: off.
 */
export function setRestingLight(p, colorName) {
    fader.setResting(p, colorName);
}

/**
 * Shows or hides the state of the buttons around the grid (active page,
 * arrows), on screen and on the Launchpad, while something else draws on them
 * (the Studio's frame editor). Hidden states are still kept up to date and
 * come back when shown again. The caller flushes (flushPhysicalColors).
 * @param {boolean} shown
 */
export function setButtonStatesShown(shown) {
    if (fader.restingShown === shown) return;
    fader.restingShown = shown;
    setButtonStatesHidden(!shown);
    // Buttons playing a light keep it: they show (or not) their state when it ends.
    SIDE_BUTTON_POSITIONS.forEach(p => {
        if (!fader.activeFades.has(`${p[0]},${p[1]}`)) fader.rest(p);
    });
}

/**
 * Starts the animation loop, unless it is already running.
 */
export function startAnimationLoop() {
    if (animationFrameId === null) animationLoop(performance.now());
}

startAnimationLoop();

// Initialize the library
createAnimationLibrary();

const SCROLL_DIRECTIONS = ['left', 'right', 'up', 'down', 'top', 'bottom'];
// "scroll from top" moves the text down; "scroll from bottom" moves it up.
const SCROLL_DIRECTION_ALIASES = { top: 'down', bottom: 'up' };

/**
 * Parses a dynamic text light name:
 * - `scroll_<TEXT>_<color>` or `scroll_<direction>_<TEXT>_<color>` (direction defaults to left);
 * - `text_<TEXT>_<color>`.
 * @param {string} name
 * @returns {{kind: 'scroll'|'text', text: string, color: string, direction?: string}|null}
 *   Null when the name is not a (complete) dynamic light.
 */
export function parseDynamicLight(name) {
    const parts = name.split('_');
    if (parts[0] === 'scroll' && parts.length >= 3) {
        const possibleDirection = parts[1].toLowerCase();
        const hasDirection = parts.length >= 4 && SCROLL_DIRECTIONS.includes(possibleDirection);
        const [text, color] = hasDirection ? [parts[2], parts[3]] : [parts[1], parts[2]];
        if (!text || !color) return null;
        const direction = hasDirection ? (SCROLL_DIRECTION_ALIASES[possibleDirection] || possibleDirection) : 'left';
        return { kind: 'scroll', text, color, direction };
    }
    if (parts[0] === 'text' && parts.length >= 3) {
        return { kind: 'text', text: parts[1], color: parts[2] };
    }
    return null;
}

/**
 * Triggers an animation by name.
 * @param {string} name - The name of the animation in the registry.
 * @param {number} x - The X coordinate (0-7).
 * @param {number} y - The Y coordinate (0-7).
 * @param {number} duration - Total duration in seconds.
 */
export function triggerAnimation(name, x, y, duration) {
    const dynamic = parseDynamicLight(name);
    if (dynamic?.kind === 'scroll') {
        const durationMs = duration ? duration * 1000 : 3000;
        activeAnimations.add(new ScrollingTextAnimation(dynamic.text, dynamic.color, durationMs, dynamic.direction));
        flushPhysicalColors();
        return;
    }
    if (dynamic?.kind === 'text') {
        const durationMs = duration ? duration * 1000 : 1000;
        activeAnimations.add(new TextAnimation(dynamic.text, dynamic.color, durationMs));
        flushPhysicalColors();
        return;
    }

    const anim = animations[name];
    if (anim && anim.on) {
        anim.on(x, y, duration ? duration * 1000 : undefined);
        flushPhysicalColors();
    }
}

/**
 * Releases an animation (stops it if it's momentary).
 * @param {string} name - The name of the animation in the registry.
 * @param {number} x - The X coordinate (0-7).
 * @param {number} y - The Y coordinate (0-7).
 */
export function releaseAnimation(name, x, y) {
    const anim = animations[name];
    if (anim && anim.type === 'momentary' && anim.off) {
        anim.off(x, y);
        flushPhysicalColors();
    }
}
