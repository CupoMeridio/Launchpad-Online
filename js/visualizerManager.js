/**
 * VISUALIZER INSTANCE (visualizerManager.js)
 *
 * Holds the visualizer, which exists only once audio is unlocked (it needs the
 * AnalyserNode), so modules reach it without a global. Callers use
 * `getVisualizer()?.method()`: before it exists, a setting simply does nothing.
 */

/** @type {import('./visualizer.js').Visualizer|null} */
let visualizerInstance = null;

/**
 * Sets the visualizer instance (called by app.js after initialization).
 * @param {import('./visualizer.js').Visualizer|null} instance
 */
export function setVisualizer(instance) {
    visualizerInstance = instance;
}

/**
 * @returns {import('./visualizer.js').Visualizer|null} The visualizer, or null before audio is unlocked.
 */
export function getVisualizer() {
    return visualizerInstance;
}
