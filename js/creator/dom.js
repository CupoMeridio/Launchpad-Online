/**
 * DOM HELPERS (creator/dom.js)
 */

import { translate } from '../i18n.js';
import { showNotification } from '../notifications.js';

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
 * Adds a listener to an element (by id) or target, if present.
 * @returns {*} The target, or null.
 */
export function listen(targetOrId, eventName, listener, options = false) {
    const target = resolveTarget(targetOrId);
    if (target) {
        target.addEventListener(eventName, listener, options);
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
 * Wires a number input to its setter. Values are applied while typing when
 * valid. Once committed, a value out of range becomes the nearest allowed one
 * and a message says why; an emptied field gets back the value it had before.
 * Without this, the field would keep the last valid prefix (40 typed, 4 kept).
 * @param {string} id
 * @param {object} options
 * @param {function(): object|null} options.target - What is being edited (a step, a frame...).
 *   It can change while the field has the focus, e.g. by pressing a pad on the Launchpad.
 * @param {string} options.field - The target's property the input shows.
 * @param {function(string|number): boolean} options.set - Returns false for a value it rejects.
 * @param {number} options.min
 * @param {number} [options.max]
 */
export function bindNumberInput(id, { target, field, set, min, max = Infinity }) {
    const input = resolveTarget(id);
    let edited = null;
    let before;
    const remember = () => {
        edited = target();
        before = edited?.[field];
    };
    const rememberNewTarget = () => {
        if (target() !== edited) remember();
    };

    listen(input, 'focus', remember);
    listen(input, 'input', () => {
        rememberNewTarget();
        set(input.value);
    });
    listen(input, 'change', () => {
        rememberNewTarget();
        const value = Number.parseFloat(input.value);
        if (!Number.isFinite(value)) {
            set(before);
        } else if (value > max) {
            set(max);
            showNotification(translate('creator.valueTooHigh', { max }), 'warning');
        } else if (value < min) {
            set(min);
            showNotification(translate('creator.valueTooLow', { min }), 'warning');
        } else if (!set(value)) {
            set(Math.round(value)); // Whole numbers only
        }
        remember();
        input.value = String(before ?? '');
    });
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
