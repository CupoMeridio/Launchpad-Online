/**
 * CREATOR SESSION CORE (creatorSession/core.js)
 *
 * The base of the Studio Creator's model: the draft being edited, the editor's
 * navigation state (page, pad, step, mode, view), imports in flight, and the
 * change notifications every editing layer shares.
 *
 * The session is built as a chain of three layers:
 *   CreatorSessionCore -> ProjectEditing -> AnimationEditing
 * Each layer adds one editing domain and inherits this file's notification
 * mechanism, so the public `ProjectCreatorSession` keeps a single flat API even
 * though its code lives in one module per domain.
 *
 * DOM-free, so all editor operations are testable headlessly.
 */

import { LAUNCHPAD_PADS, MAX_PROJECT_PAGES } from '../constants.js';
import { removePerformancePage } from '../performanceModel.js';
import {
    createDraft,
    createProjectPage,
    isDraftDirty,
    getPadSteps,
    removePageChangesTo
} from '../projectCreatorModel.js';

/**
 * A change notification. `type` says which part of the state changed:
 * - 'draft':       a draft was opened/replaced, or the editor was closed;
 * - 'page':        the active page changed, or pages were added/removed;
 * - 'selection':   the active pad or step changed;
 * - 'pads':        pad content changed; `field` is 'steps' | 'sample' | 'light' | 'sync' |
 *                  'duration' | 'pageChange';
 * - 'meta':        project metadata changed; `field` is 'name' | 'targetDevice' |
 *                  'artist' | 'title' | 'creator' | 'difficulty' | 'origin' |
 *                  'description' | 'video';
 * - 'theme':       the appearance changed; `aspect` is 'background' | 'skin' | 'icon' | 'visualizer' | 'layout',
 *                  and for 'visualizer' `keys` lists the changed settings;
 * - 'mode':        the studio sub-mode (edit/live) changed;
 * - 'view':        the creator view (pads/theme) changed;
 * - 'lightPicker': the light category or the pending text animation changed;
 * - 'animations':  a custom animation changed; `field` is 'list' (added/removed),
 *                  'meta' (name, playback), 'frames' (added/removed/moved), 'pads', 'timing'
 *                  or 'stroke' (pads painted by dragging: frequent, one per pad crossed);
 * - 'performance': the recorded performance changed;
 * - 'animationEditor': the animation, frame or brush being edited changed.
 * @typedef {{type: string, field?: string, aspect?: string, keys?: string[]}} SessionChange
 */

export class CreatorSessionCore {
    /** @type {Set<function(SessionChange[]): void>} */
    #listeners = new Set();
    #batchDepth = 0;
    /** @type {SessionChange[]} */
    #pendingChanges = [];

    constructor() {
        // The notification surface the editing layers of the chain use. The
        // queue itself stays private, so a notification can only be emitted
        // here (notify) or alongside the dirty mark (commit).
        this.changes = Object.freeze({
            notify: change => this.#notify(change),
            commit: change => this.#commit(change)
        });
        // Only ever increases, across sessions too: an import started in a
        // session that was closed must never match an id of a later one.
        this.activeImportId = 0;
        this.#resetCore();
    }

    // ------------------------------------------------------------------------
    // Change notifications
    // ------------------------------------------------------------------------

    /**
     * Registers a listener called with the changes of each mutation (or of a
     * whole `batch`).
     * @param {function(SessionChange[]): void} listener
     * @returns {function(): void} Unsubscribe function.
     */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    /**
     * Runs several mutations and notifies their changes once, at the end, so
     * the view re-renders a single time.
     * @template T
     * @param {function(): T} mutate
     * @returns {T}
     */
    batch(mutate) {
        this.#batchDepth++;
        try {
            return mutate();
        } finally {
            this.#batchDepth--;
            if (this.#batchDepth === 0) this.#flush();
        }
    }

    /** @param {SessionChange} change */
    #notify(change) {
        this.#pendingChanges.push(change);
        if (this.#batchDepth === 0) this.#flush();
    }

    #flush() {
        if (this.#pendingChanges.length === 0) return;
        const changes = this.#pendingChanges;
        this.#pendingChanges = [];
        this.#listeners.forEach(listener => listener(changes));
    }

    /** Marks the draft modified and notifies the change. */
    #commit(change) {
        this.markModified();
        this.#notify(change);
    }

    // ------------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------------

    /**
     * Clears the session. Each editing layer extends it to clear its own state,
     * so this layer never depends on the ones built on top of it.
     */
    reset() {
        this.#resetCore();
    }

    // Also called by the constructor: a constructor must not call methods that
    // subclasses override, since they would run before the subclass is set up.
    #resetCore() {
        this.draft = null;
        this.isNewProject = false;
        this.editorActive = false;
        this.activePageIndex = 0;
        this.activePadIndex = null;
        this.activeStepIndex = 0;
        this.studioSubMode = 'edit';
        this.activeCreatorView = 'pads';
        this.activeLightCategory = 'all';
        this.pendingTextAnimation = null;
    }

    /**
     * @param {object|null} [initialDraft] - An imported project; null starts a new one.
     * @param {string} [connectedType] - 'legacy' | 'rgb': the connected Launchpad, which
     *   a new project is designed for. Without one, the default applies.
     */
    open(initialDraft = null, connectedType = undefined) {
        // One place defines a clean session; opening then only layers the new draft.
        this.reset();
        this.draft = initialDraft || createDraft('', null, { targetDevice: connectedType });
        this.isNewProject = !initialDraft;
        this.editorActive = true;
        this.activePadIndex = 0;
        this.changes.notify({ type: 'draft' });
    }

    close() {
        this.activeImportId++;
        // Closing is a full reset, so nothing (light category, animation
        // selection, view) leaks into the next session.
        this.reset();
        this.changes.notify({ type: 'draft' });
    }

    isEditorActive() {
        return this.editorActive;
    }

    /**
     * The draft being edited. Read-only for callers: change it through the
     * session's methods so modifications are tracked and notified.
     * @returns {object|null}
     */
    getDraft() {
        return this.draft;
    }

    markModified() {
        if (this.draft) {
            this.draft.changeCount++;
        }
    }

    isDirty() {
        return isDraftDirty(this.draft);
    }

    markSaved() {
        if (this.draft) {
            this.draft.savedChangeCount = this.draft.changeCount;
        }
    }

    // ------------------------------------------------------------------------
    // Imports in flight
    // ------------------------------------------------------------------------

    /** Starts a new import; any earlier one becomes stale. @returns {number} */
    nextImportId() {
        return ++this.activeImportId;
    }

    /**
     * True while `importId` is still the latest import and the editor is open,
     * i.e. its result may still be applied.
     * @param {number} importId
     * @returns {boolean}
     */
    isImportCurrent(importId) {
        return importId === this.activeImportId && this.editorActive;
    }

    // ------------------------------------------------------------------------
    // Pages and selection
    // ------------------------------------------------------------------------

    getActivePageIndex() {
        return this.activePageIndex;
    }

    getCurrentPage() {
        return this.draft?.pages[this.activePageIndex] || null;
    }

    setActivePageIndex(index) {
        if (!this.editorActive || !Number.isInteger(index) || index < 0 || !this.draft || index >= this.draft.pages.length) {
            return false;
        }
        this.activePageIndex = index;
        this.pendingTextAnimation = null;
        this.changes.notify({ type: 'page' });
        return true;
    }

    addPage() {
        if (!this.draft || this.draft.pages.length >= MAX_PROJECT_PAGES) {
            return false;
        }
        this.draft.pages.push(createProjectPage(this.draft.pages.length + 1));
        this.activePageIndex = this.draft.pages.length - 1;
        this.pendingTextAnimation = null;
        this.changes.commit({ type: 'page' });
        return true;
    }

    removePage(index = this.activePageIndex) {
        if (!this.draft || this.draft.pages.length <= 1 || index < 0 || index >= this.draft.pages.length) {
            return false;
        }
        const previousActive = this.activePageIndex;
        this.draft.pages.splice(index, 1);
        removePageChangesTo(this.draft, index);
        this.draft.performance = removePerformancePage(this.draft.performance, index);
        // Removing a page before the active one shifts its index; removing the
        // active one selects the neighbour that took its place.
        const nextActive = index < previousActive ? previousActive - 1 : previousActive;
        this.activePageIndex = Math.max(0, Math.min(nextActive, this.draft.pages.length - 1));
        this.pendingTextAnimation = null;
        this.changes.commit({ type: 'page' });
        return true;
    }

    getActivePadIndex() {
        return this.activePadIndex;
    }

    setActivePadIndex(index) {
        if (index !== null && (!this.editorActive || !Number.isInteger(index) || index < 0 || index >= LAUNCHPAD_PADS)) {
            return false;
        }
        this.activePadIndex = index;
        this.activeStepIndex = 0;
        this.pendingTextAnimation = null;
        this.changes.notify({ type: 'selection' });
        return true;
    }

    getActiveStepIndex() {
        return this.activeStepIndex;
    }

    setActiveStepIndex(index) {
        const page = this.getCurrentPage();
        if (!page || this.activePadIndex === null || !Number.isInteger(index) || index < 0) {
            return false;
        }
        if (index >= getPadSteps(page, this.activePadIndex).length) {
            return false;
        }
        this.activeStepIndex = index;
        this.changes.notify({ type: 'selection' });
        return true;
    }

    getCurrentStep() {
        const page = this.getCurrentPage();
        if (!page || this.activePadIndex === null) return null;
        const steps = getPadSteps(page, this.activePadIndex);
        return steps[this.activeStepIndex] || steps[0] || null;
    }

    // ------------------------------------------------------------------------
    // Editor modes and light picker
    // ------------------------------------------------------------------------

    getStudioSubMode() {
        return this.studioSubMode;
    }

    setStudioSubMode(mode) {
        if (mode !== 'edit' && mode !== 'live') return false;
        // Clicking the mode already active must not stop playback or mark dirty.
        if (mode === this.studioSubMode) return true;
        this.studioSubMode = mode;
        this.changes.notify({ type: 'mode' });
        return true;
    }

    getActiveCreatorView() {
        return this.activeCreatorView;
    }

    setCreatorView(view) {
        if (!['pads', 'theme', 'animations'].includes(view)) return false;
        if (view === this.activeCreatorView) return true;
        this.activeCreatorView = view;
        this.changes.notify({ type: 'view' });
        return true;
    }

    getActiveLightCategory() {
        return this.activeLightCategory;
    }

    setActiveLightCategory(category) {
        if (typeof category !== 'string') return false;
        if (category === this.activeLightCategory) return true;
        this.activeLightCategory = category;
        this.changes.notify({ type: 'lightPicker' });
        return true;
    }

    getPendingTextAnimation() {
        return this.pendingTextAnimation;
    }

    setPendingTextAnimation(pending) {
        this.pendingTextAnimation = pending;
        this.changes.notify({ type: 'lightPicker' });
    }

    // ------------------------------------------------------------------------
    // Pad source
    // ------------------------------------------------------------------------

    /**
     * Pad source contract (see PadSource in interaction.js). Draft steps are
     * PadSteps, so they are returned as-is.
     * - Live mode: round-robin through the pad's steps using the shared cursor.
     * - Edit mode: the selected pad plays its selected step, others step 0;
     *   the cursor never advances.
     * @param {number} index - Pad index (0-63).
     * @param {function(string): number} [getCursorFn] - Reads a round-robin cursor.
     * @returns {import('../interaction.js').PadPlayback|null}
     */
    getPadPlayback(index, getCursorFn = null) {
        const page = this.getCurrentPage();
        if (!page) return null;
        const steps = getPadSteps(page, index);
        const totalSteps = Math.max(steps.length, 1);
        const soundKey = `draft:${this.activePageIndex}:${index}`;

        if (this.studioSubMode === 'live') {
            const counterKey = `${this.activePageIndex}:${index}`;
            const stepIndex = typeof getCursorFn === 'function' ? getCursorFn(counterKey) % totalSteps : 0;
            return { step: steps[stepIndex], stepIndex, totalSteps, soundKey, counterKey };
        }

        const stepIndex = (index === this.activePadIndex && steps[this.activeStepIndex]) ? this.activeStepIndex : 0;
        return { step: steps[stepIndex], stepIndex, totalSteps, soundKey, counterKey: null };
    }
}
