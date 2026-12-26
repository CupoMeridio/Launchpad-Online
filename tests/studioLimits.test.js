/**
 * The Studio's limits are never silent: a number out of range becomes the
 * nearest allowed one with a message, and a button at its limit says so.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs();
const getStubElement = globalThis.document.getElementById;
globalThis.document.getElementById = (id) => {
    const element = getStubElement(id);
    element.options ??= [];
    return element;
};

const { initializeProjectCreator, openCreator } = await import('../js/creator/index.js');
const { creatorSession } = await import('../js/projectCreatorState.js');
const { MAX_PAD_STEPS, MAX_PROJECT_PAGES, MIN_LIGHT_DURATION_SEC } = await import('../js/constants.js');
const { MAX_CUSTOM_FRAMES, MAX_REPEATS, MIN_FRAME_DURATION_MS } = await import('../js/customAnimationModel.js');

initializeProjectCreator();
await openCreator();

const field = id => globalThis.document.getElementById(id);
const fire = (id, type) => field(id).dispatchEvent({ type, target: field(id) });

/** Types text one key at a time, as a user would, then leaves the field. */
function type(id, text) {
    fire(id, 'focus');
    for (let length = 1; length <= text.length; length++) {
        field(id).value = text.slice(0, length);
        fire(id, 'input');
    }
    field(id).value = text;
    fire(id, 'input');
    fire(id, 'change');
    return field(id).value;
}

/** Runs an action and returns the messages it showed. */
function messagesOf(action) {
    const container = globalThis.document.getElementById('notification-container');
    const shown = [];
    const append = container.appendChild.bind(container);
    container.appendChild = child => { shown.push(child); return append(child); };
    action();
    container.appendChild = append;
    return shown.length;
}

test('frame duration has a minimum and no maximum', () => {
    creatorSession.createAnimation('Long');
    assert.equal(messagesOf(() => type('creator-anim-frame-duration', '20000')), 0);
    assert.equal(creatorSession.getActiveFrame().duration, 20000, 'not the 2000 typed on the way');
    assert.equal(messagesOf(() => type('creator-anim-frame-duration', '5')), 1);
    assert.equal(creatorSession.getActiveFrame().duration, MIN_FRAME_DURATION_MS);
    assert.equal(field('creator-anim-frame-duration').value, String(MIN_FRAME_DURATION_MS));
});

test('an emptied field gets back the value it had, not a leftover of the typing', () => {
    type('creator-anim-frame-duration', '2000');
    fire('creator-anim-frame-duration', 'focus');
    for (const text of ['200', '20', '2', '']) {
        field('creator-anim-frame-duration').value = text;
        fire('creator-anim-frame-duration', 'input');
    }
    fire('creator-anim-frame-duration', 'change');
    assert.equal(creatorSession.getActiveFrame().duration, 2000);
});

test('repeats out of range go to the nearest limit, with a message', () => {
    assert.equal(messagesOf(() => type('creator-anim-repeats', '40')), 1);
    assert.equal(creatorSession.getActiveAnimation().repeats, MAX_REPEATS, 'not the 4 typed on the way');
    assert.equal(messagesOf(() => type('creator-anim-repeats', '0')), 1);
    assert.equal(creatorSession.getActiveAnimation().repeats, 1);
    assert.equal(type('creator-anim-repeats', '2.6'), '3', 'whole numbers only');
});

test('light duration has a minimum and no maximum', () => {
    creatorSession.setActivePadIndex(0);
    assert.equal(messagesOf(() => type('creator-light-duration', '90')), 0);
    assert.equal(creatorSession.getCurrentStep().duration, 90);
    assert.equal(messagesOf(() => type('creator-light-duration', '0')), 1);
    assert.equal(creatorSession.getCurrentStep().duration, MIN_LIGHT_DURATION_SEC);
});

test('a pad pressed while the field has the focus never gets the other pad\'s duration', () => {
    creatorSession.setActivePadIndex(1);
    creatorSession.setStepLightDuration(1, 0, 7);
    creatorSession.setActivePadIndex(0);
    creatorSession.setStepLightDuration(0, 0, 3);
    fire('creator-light-duration', 'focus');
    creatorSession.setActivePadIndex(1); // pressed on the Launchpad: the field keeps the focus
    field('creator-light-duration').value = '';
    fire('creator-light-duration', 'input');
    fire('creator-light-duration', 'change');
    assert.equal(creatorSession.getCurrentStep().duration, 7);
});

test('buttons at their limit stay clickable and explain it', () => {
    const cases = [
        ['creator-add-page', MAX_PROJECT_PAGES, () => creatorSession.getDraft().pages.length],
        ['creator-anim-add-frame', MAX_CUSTOM_FRAMES, () => creatorSession.getActiveAnimation().frames.length],
        ['creator-anim-duplicate-frame', MAX_CUSTOM_FRAMES, () => creatorSession.getActiveAnimation().frames.length]
    ];
    for (const [id, max, count] of cases) {
        while (count() < max) fire(id, 'click');
        assert.equal(messagesOf(() => fire(id, 'click')), 1, id);
        assert.equal(count(), max, id);
        assert.ok(!field(id).disabled, id);
    }
    creatorSession.setActivePadIndex(0);
    for (let i = 1; i < MAX_PAD_STEPS; i++) fire('creator-add-step', 'click');
    assert.equal(messagesOf(() => fire('creator-add-step', 'click')), 1);
    assert.ok(!field('creator-add-step').disabled);
});

test('the labels name the limits the code applies', () => {
    for (const language of ['it', 'en', 'de', 'es', 'fr']) {
        const texts = JSON.parse(fs.readFileSync(new URL(`../locales/${language}.json`, import.meta.url), 'utf8'));
        assert.match(texts['creator.anim.repeats'], new RegExp(`\\b1 .*\\b${MAX_REPEATS}\\b`), language);
        assert.match(texts['creator.anim.frameDuration'], new RegExp(`\\b${MIN_FRAME_DURATION_MS}\\b`), language);
        assert.match(texts['creator.lightDuration'], new RegExp(`\\b${MIN_LIGHT_DURATION_SEC}\\b`), language);
    }
});
