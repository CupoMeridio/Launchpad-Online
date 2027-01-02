/**
 * PROJECT EDITING (creatorSession/projectEditing.js)
 *
 * The session layer that edits the draft itself: catalog metadata, appearance
 * and pad steps (samples, lights, timing). It inherits the notification
 * mechanism from CreatorSessionCore, so every edit marks the draft modified and
 * notifies subscribers with what changed.
 *
 * DOM-free, like the rest of the session.
 */

import {
    DEFAULT_LIGHT_DURATION_SEC,
    MIN_LIGHT_DURATION_SEC,
    PROJECT_DIFFICULTIES,
    PROJECT_ORIGINS,
    normalizeTargetDevice
} from '../constants.js';
import {
    addPadStep,
    removePadStep,
    assignPadStepLight,
    setPadStepLightSync,
    setPadStepLightDuration,
    setPadStepPageChange,
    removePadStepSample,
    assignPadStepSample
} from '../projectCreatorModel.js';
import { normalizePerformance } from '../performanceModel.js';
import { normalizeVisualizer } from '../appearanceModel.js';
import { CreatorSessionCore } from './core.js';

const APPEARANCE_ASSET_KEYS = ['background', 'skin', 'icon'];

function isValidLightDuration(value) {
    return Number.isFinite(value) && value >= MIN_LIGHT_DURATION_SEC;
}

export class ProjectEditing extends CreatorSessionCore {
    // ------------------------------------------------------------------------
    // Project metadata and appearance
    // ------------------------------------------------------------------------

    /** @param {string} name @returns {boolean} True if the name changed. */
    setName(name) {
        if (!this.draft || typeof name !== 'string' || name === this.draft.name) return false;
        this.draft.name = name;
        this.changes.commit({ type: 'meta', field: 'name' });
        return true;
    }

    /** @param {string} targetDevice @returns {boolean} True if the target changed. */
    setTargetDevice(targetDevice) {
        const normalized = normalizeTargetDevice(targetDevice);
        if (!this.draft || normalized === this.draft.targetDevice) return false;
        this.draft.targetDevice = normalized;
        this.changes.commit({ type: 'meta', field: 'targetDevice' });
        return true;
    }

    /**
     * A Launchpad was connected: a new project still untouched is designed for
     * it. Any other keeps its target, which the user or its author chose.
     * @param {string} [connectedType] - 'legacy' | 'rgb', undefined when disconnected.
     * @returns {boolean} True if the target changed.
     */
    followConnectedDevice(connectedType) {
        if (!connectedType || !this.isNewProject || this.draft.changeCount > 0) return false;
        if (this.draft.targetDevice === connectedType) return false;
        this.draft.targetDevice = connectedType;
        this.changes.notify({ type: 'meta', field: 'targetDevice' }); // Not an edit: nothing to save
        return true;
    }

    /**
     * Updates a free-text catalog field. The raw value is kept so the input is
     * not rewritten while the user types; export trims it.
     * @param {string} field
     * @param {string} value
     * @returns {boolean} True if the value changed.
     */
    #setMetadataField(field, value) {
        if (!this.draft || typeof value !== 'string' || value === this.draft[field]) return false;
        this.draft[field] = value;
        this.changes.commit({ type: 'meta', field });
        return true;
    }

    /** @param {string} value - Any value outside the allowed list clears the field. */
    #setMetadataChoice(field, value, allowed) {
        if (typeof value !== 'string') return false;
        const next = value === '' || allowed.includes(value) ? value : '';
        return this.#setMetadataField(field, next);
    }

    setArtist(value) {
        return this.#setMetadataField('artist', value);
    }

    setTitle(value) {
        return this.#setMetadataField('title', value);
    }

    setCreator(value) {
        return this.#setMetadataField('creator', value);
    }

    setDifficulty(value) {
        return this.#setMetadataChoice('difficulty', value, PROJECT_DIFFICULTIES);
    }

    setOrigin(value) {
        return this.#setMetadataChoice('origin', value, PROJECT_ORIGINS);
    }

    setDescription(value) {
        return this.#setMetadataField('description', value);
    }

    setVideo(value) {
        return this.#setMetadataField('video', value);
    }

    /**
     * @param {'background'|'skin'|'icon'} key
     * @param {File|Blob|string|null} asset - Catalog path, uploaded file, or null to clear.
     * @returns {boolean}
     */
    setAppearanceAsset(key, asset) {
        if (!this.draft || !APPEARANCE_ASSET_KEYS.includes(key)) return false;
        const next = asset || null;
        if (this.draft.appearance[key] === next) return true;
        this.draft.appearance[key] = next;
        this.changes.commit({ type: 'theme', aspect: key });
        return true;
    }

    /**
     * Updates some visualizer settings; the result is normalized.
     * @param {object} patch - Any of mode, color1, color2, gradient, gradientDirection.
     * @returns {boolean}
     */
    updateVisualizer(patch) {
        if (!this.draft || !patch) return false;
        const current = this.draft.appearance.visualizer;
        const next = normalizeVisualizer({ visualizer: { ...current, ...patch } });
        if (JSON.stringify(current) === JSON.stringify(next)) return true;
        this.draft.appearance.visualizer = next;
        this.changes.commit({ type: 'theme', aspect: 'visualizer', keys: Object.keys(patch) });
        return true;
    }

    /**
     * Sets the project's rotation and/or size override.
     * @param {{rotation?: number|null, size?: number|null}} patch
     * @returns {boolean}
     */
    setLayout(patch) {
        if (!this.draft || !patch) return false;
        let changed = false;
        ['rotation', 'size'].forEach(key => {
            if (!(key in patch)) return;
            const value = typeof patch[key] === 'number' ? patch[key] : null;
            if (this.draft.appearance[key] !== value) {
                this.draft.appearance[key] = value;
                changed = true;
            }
        });
        if (changed) this.changes.commit({ type: 'theme', aspect: 'layout' });
        return true;
    }

    // ------------------------------------------------------------------------
    // Pad steps
    // ------------------------------------------------------------------------

    addStep(padIndex = this.activePadIndex) {
        const page = this.getCurrentPage();
        if (!page || padIndex === null) return -1;
        const newStepIndex = addPadStep(page, padIndex);
        if (newStepIndex === -1) return -1; // MAX_PAD_STEPS reached
        if (padIndex === this.activePadIndex) {
            this.activeStepIndex = newStepIndex;
        }
        this.changes.commit({ type: 'pads', field: 'steps' });
        return newStepIndex;
    }

    removeStep(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex) {
        const page = this.getCurrentPage();
        if (!page || padIndex === null) return false;
        if (!removePadStep(page, padIndex, stepIndex)) return false;
        if (padIndex === this.activePadIndex && this.activeStepIndex > 0) {
            this.activeStepIndex--;
        }
        this.changes.commit({ type: 'pads', field: 'steps' });
        return true;
    }

    /**
     * Decodes `file` and assigns it to the step selected when the call starts.
     * Late results are discarded if that step changed meanwhile ('superseded')
     * or another draft was opened ('stale').
     * @param {File|Blob} file
     * @param {function(File|Blob): Promise<AudioBuffer>} decoder
     * @returns {Promise<'assigned'|'failed'|'superseded'|'stale'>}
     */
    async assignStepSample(file, decoder) {
        const draft = this.draft;
        const result = await assignPadStepSample(this.getCurrentPage(), this.activePadIndex, this.activeStepIndex, file, decoder);
        // Another draft opened meanwhile: nothing to re-render or mark modified.
        if (this.draft !== draft) return 'stale';
        if (result === 'assigned') {
            this.changes.commit({ type: 'pads', field: 'sample' });
        }
        return result;
    }

    removeStepSample(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex) {
        const page = this.getCurrentPage();
        if (!page || padIndex === null) return false;
        removePadStepSample(page, padIndex, stepIndex);
        this.changes.commit({ type: 'pads', field: 'sample' });
        return true;
    }

    /** @param {object[]} events - The recorded performance (see performanceModel.js); empty to remove it. */
    setPerformance(events) {
        if (!this.draft) return false;
        this.draft.performance = normalizePerformance(events);
        this.changes.commit({ type: 'performance' });
        return true;
    }

    assignStepLight(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex, animationName = null) {
        const page = this.getCurrentPage();
        if (!page || padIndex === null) return false;
        assignPadStepLight(page, padIndex, stepIndex, animationName);
        this.changes.commit({ type: 'pads', field: 'light' });
        return true;
    }

    removeStepLight(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex) {
        return this.assignStepLight(padIndex, stepIndex, null);
    }

    /** @param {number|null} pageChange - Page the selected step leads to (0-based), or null to stay. */
    setStepPageChange(pageChange) {
        const page = this.getCurrentPage();
        if (!page || this.activePadIndex === null) return false;
        if (pageChange !== null && !this.draft.pages[pageChange]) return false;
        setPadStepPageChange(page, this.activePadIndex, this.activeStepIndex, pageChange);
        this.changes.commit({ type: 'pads', field: 'pageChange' });
        return true;
    }

    setStepLightSync(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex, sync = true) {
        const page = this.getCurrentPage();
        if (!page || padIndex === null) return false;
        setPadStepLightSync(page, padIndex, stepIndex, sync);
        this.changes.commit({ type: 'pads', field: 'sync' });
        return true;
    }

    setStepLightDuration(padIndex = this.activePadIndex, stepIndex = this.activeStepIndex, duration = DEFAULT_LIGHT_DURATION_SEC) {
        const page = this.getCurrentPage();
        const value = Number.parseFloat(duration);
        if (!page || padIndex === null || !isValidLightDuration(value)) return false;
        setPadStepLightDuration(page, padIndex, stepIndex, Math.round(value * 10) / 10);
        this.changes.commit({ type: 'pads', field: 'duration' });
        return true;
    }
}
