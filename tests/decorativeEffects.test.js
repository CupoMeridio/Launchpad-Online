/**
 * Switches of Options > App performance (js/decorativeEffects.js): saved,
 * applied at startup and on change, and explained next to the controls of the
 * effects they turn off.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map([['effects.padGlow', '0']]);
globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value)
};

const toggles = new Map(['video-backgrounds-toggle', 'pad-glow-toggle', 'visualizer-toggle'].map(id => [id, {
    checked: null,
    addEventListener(_type, listener) { this.change = (checked) => { this.checked = checked; listener(); }; }
}]));
const notes = { video: { hidden: null }, visualizer: { hidden: null } };
const rootClasses = new Set();
globalThis.document = {
    documentElement: { classList: { toggle: (name, on) => (on ? rootClasses.add(name) : rootClasses.delete(name)) } },
    getElementById: id => toggles.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: (selector) => {
        const note = notes[selector.match(/data-effect-off-note="(\w+)"/)?.[1]];
        return note ? [note] : [];
    }
};

const { applyVisualizerSwitch, bindDecorativeEffects } = await import('../js/decorativeEffects.js');
const { setVisualizer } = await import('../js/visualizerManager.js');

test('the switches start as saved, are applied at once and remembered', () => {
    bindDecorativeEffects();
    assert.equal(toggles.get('video-backgrounds-toggle').checked, true, 'on unless turned off');
    assert.equal(toggles.get('pad-glow-toggle').checked, false);
    assert.ok(rootClasses.has('pad-glow-off'));
    assert.equal(notes.video.hidden, true);

    toggles.get('pad-glow-toggle').change(true);
    assert.ok(!rootClasses.has('pad-glow-off'));
    assert.equal(store.get('effects.padGlow'), '1');

    toggles.get('video-backgrounds-toggle').change(false);
    assert.equal(notes.video.hidden, false, 'the background panel explains why no video shows');
    assert.equal(store.get('effects.videoBackgrounds'), '0');
});

test('a visualizer created after the switch was turned off obeys it', () => {
    toggles.get('visualizer-toggle').change(false);
    const calls = [];
    setVisualizer({ setAllowed: allowed => calls.push(allowed) });
    applyVisualizerSwitch();
    toggles.get('visualizer-toggle').change(true);
    assert.deepEqual(calls, [false, true]);
    assert.equal(notes.visualizer.hidden, true);
});
