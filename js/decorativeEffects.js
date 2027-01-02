/**
 * DECORATIVE EFFECTS MODULE (decorativeEffects.js)
 *
 * The switches of Options > App performance: heavy effects that are there only
 * for the look, which a slow device can do without. They apply to every
 * project, over what its appearance asks for, and never touch the lights of a
 * connected Launchpad.
 */

import { setVideoBackgroundsAllowed } from './background.js';
import { bindSwitch } from './formControls.js';
import { SETTINGS_KEYS, getSwitchSetting } from './settings.js';
import { getVisualizer } from './visualizerManager.js';

/** Each effect: the checkbox that drives it, where it is saved, how it is applied. */
const EFFECTS = {
    video: {
        toggleId: 'video-backgrounds-toggle',
        key: SETTINGS_KEYS.VIDEO_BACKGROUNDS,
        apply: setVideoBackgroundsAllowed
    },
    glow: {
        toggleId: 'pad-glow-toggle',
        key: SETTINGS_KEYS.PAD_GLOW,
        apply: (enabled) => document.documentElement.classList.toggle('pad-glow-off', !enabled)
    },
    visualizer: {
        toggleId: 'visualizer-toggle',
        key: SETTINGS_KEYS.VISUALIZER,
        // Before audio is unlocked there is no visualizer: app.js calls applyVisualizerSwitch then.
        apply: (enabled) => getVisualizer()?.setAllowed(enabled)
    }
};

/**
 * Applies an effect's switch, and shows or hides the notes that explain, next
 * to the controls of an effect turned off here, why they do nothing.
 * @param {string} name - A key of EFFECTS.
 */
function applyEffect(name) {
    const enabled = getSwitchSetting(EFFECTS[name].key);
    EFFECTS[name].apply(enabled);
    document.querySelectorAll(`[data-effect-off-note="${name}"]`).forEach(note => { note.hidden = enabled; });
}

/** Applies the visualizer's switch to the visualizer just created. */
export function applyVisualizerSwitch() {
    applyEffect('visualizer');
}

/** Applies the saved switches and binds their checkboxes. */
export function bindDecorativeEffects() {
    for (const [name, { toggleId, key }] of Object.entries(EFFECTS)) {
        applyEffect(name);
        bindSwitch(toggleId, key, () => applyEffect(name));
    }
}
