/**
 * DOM HELPERS (creator/dom.js)
 */

import { registerListener } from '../eventCleanup.js';

/**
 * The project metadata inputs: element id, the event carrying the change and
 * the session setter that validates it. Binding and the pre-export sync both
 * read this table, so the two can never drift apart.
 */
export const METADATA_FIELDS = Object.freeze([
    { id: 'project-creator-name', event: 'input', setter: 'setName' },
    { id: 'creator-artist', event: 'input', setter: 'setArtist' },
    { id: 'creator-title', event: 'input', setter: 'setTitle' },
    { id: 'creator-creator', event: 'input', setter: 'setCreator' },
    { id: 'creator-difficulty', event: 'change', setter: 'setDifficulty' },
    { id: 'creator-origin', event: 'change', setter: 'setOrigin' },
    { id: 'creator-description', event: 'input', setter: 'setDescription' },
    { id: 'creator-video', event: 'input', setter: 'setVideo' }
]);

/**
 * @param {string|EventTarget|null} targetOrId - An element id or the target itself.
 * @returns {*} The target, or null if the id is not in the document.
 */
function resolveTarget(targetOrId) {
    return typeof targetOrId === 'string' ? document.getElementById(targetOrId) : targetOrId;
}

/**
 * Registers a tracked listener on an element (by id) or target, if present.
 * @returns {*} The target, or null.
 */
export function listen(targetOrId, eventName, listener, options = false) {
    const target = resolveTarget(targetOrId);
    if (target) {
        registerListener(target, eventName, listener, options);
    }
    return target;
}

/**
 * Assigns properties to an element (by id) if it is present, e.g.
 * `setProps('creator-remove-step', { disabled: steps.length <= 1 })`.
 * Editor markup is optional in tests and partial layouts, so a missing
 * element is simply skipped.
 * @param {string|HTMLElement|null} targetOrId
 * @param {object} props - Properties such as value, hidden, textContent, disabled, checked.
 * @returns {HTMLElement|null} The element, or null.
 */
export function setProps(targetOrId, props) {
    const target = resolveTarget(targetOrId);
    if (target) {
        Object.assign(target, props);
    }
    return target;
}

/**
 * Wires every metadata input to its session setter.
 * @param {object} session - ProjectCreatorSession instance.
 */
export function bindMetadataFields(session) {
    METADATA_FIELDS.forEach(({ id, event, setter }) => {
        listen(id, event, changeEvent => session[setter](changeEvent.target.value));
    });
}

/**
 * Pushes the current form values into the session, for the (rare) case where an
 * input event has not been processed before the draft is exported.
 * @param {object} session - ProjectCreatorSession instance.
 */
export function syncMetadataFromForm(session) {
    METADATA_FIELDS.forEach(({ id, setter }) => {
        session[setter](document.getElementById(id)?.value ?? '');
    });
}
