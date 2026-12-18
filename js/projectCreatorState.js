/**
 * PROJECT CREATOR STATE (projectCreatorState.js)
 *
 * The Studio Creator's model: the draft being edited plus the editor state
 * (selection, sub-mode, view...). Every change goes through a method of this
 * session, which validates it, marks the draft modified when relevant and
 * notifies subscribers of WHAT changed. The view never mutates the draft and
 * never decides on its own what to re-render after an edit: it reacts to these
 * notifications in a single place.
 *
 * The implementation is one editing domain per module, chained so the session
 * keeps a single flat API and one notification mechanism:
 * - creatorSession/core.js:            lifecycle, navigation, notifications;
 * - creatorSession/projectEditing.js:  metadata, appearance, pad steps;
 * - creatorSession/animationEditing.js: the custom animations library.
 *
 * DOM-free, so all editor operations are testable headlessly.
 */

import { AnimationEditing as ProjectCreatorSession } from './creatorSession/animationEditing.js';

/** @typedef {import('./creatorSession/core.js').SessionChange} SessionChange */

/** Pencil: paints pad by pad (click or drag). Fill: paint bucket. */
export { BRUSH_TOOLS } from './creatorSession/animationEditing.js';

/** The session class: the last layer of the chain carries the whole API. */
export { ProjectCreatorSession };

export const creatorSession = new ProjectCreatorSession();
