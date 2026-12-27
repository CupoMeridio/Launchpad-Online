/**
 * PERFORMANCE PRACTICE (performancePractice.js)
 *
 * Follows a learner through a performance (see performanceModel.js), step by
 * step: a step is a pad, or several pressed together. It knows what to press
 * next and whether a press was right; waiting for it is up to the player.
 */

import { CUE_LEAD_MS, getCueLevel } from './performanceModel.js';

/** Presses this close together are one step: nobody can press them exactly at once, nor in a given order. */
const TOGETHER_MS = 80;

/**
 * @typedef {object} PracticeStep
 * @property {number} time - In ms.
 * @property {number} page
 * @property {number} pageStart - When that page comes on.
 * @property {Map<number, {presses: number, from: number}>} pads - For each pad to press, how many
 *   times it was pressed before, and when its cue starts to fill.
 */

/**
 * @param {ReturnType<import('./performanceModel.js').buildPerformanceTimeline>} timeline
 * @returns {PracticeStep[]}
 */
export function buildPracticeSteps({ actions, sections }) {
    const steps = [];
    const latestPress = new Map(); // pad -> time
    let pageStart = 0;
    for (const { type, time, page, section, pad, presses } of actions) {
        if (type === 'page') pageStart = sections[section].start;
        if (type !== 'press') continue;
        let step = steps.at(-1);
        if (!step || step.pageStart !== pageStart || time - step.time > TOGETHER_MS || step.pads.has(pad)) {
            step = { time, page, pageStart, pads: new Map() };
            steps.push(step);
        }
        step.pads.set(pad, { presses, from: Math.max(step.time - CUE_LEAD_MS, latestPress.get(pad) ?? -Infinity) });
        latestPress.set(pad, step.time);
    }
    return steps;
}

export class PerformancePractice {
    #steps;
    #index = 0;
    /** The pads of the current step still to press. */
    #missing = new Set();

    /** @param {ReturnType<import('./performanceModel.js').buildPerformanceTimeline>} timeline */
    constructor(timeline) {
        this.#steps = buildPracticeSteps(timeline);
        this.#goToStep(0);
    }

    #goToStep(index) {
        this.#index = index;
        this.#missing = new Set(this.#steps[index]?.pads.keys());
    }

    /** Starts from the first step at `time` or later. */
    startFrom(time) {
        const next = this.#steps.findIndex(step => step.time >= time);
        this.#goToStep(next === -1 ? this.#steps.length : next);
    }

    /** @returns {number} When the current step is due: the song waits there. Infinity after the last one. */
    getWaitTime() {
        return this.#steps[this.#index]?.time ?? Infinity;
    }

    /**
     * The learner pressed a pad. It is right if it belongs to the current step
     * and its cue is already on screen.
     * @param {number} pad
     * @param {number} page - The page on.
     * @param {number} position - Of the song, in ms.
     * @returns {{presses: number, completed: number|null}|null} Null if it is not right; otherwise how many
     *   times it was pressed before, and the time of the step if this press completes it.
     */
    press(pad, page, position) {
        const step = this.#steps[this.#index];
        if (!step || page !== step.page || position < step.time - CUE_LEAD_MS || !this.#missing.delete(pad)) return null;
        const { presses } = step.pads.get(pad);
        if (this.#missing.size > 0) return { presses, completed: null };
        this.#goToStep(this.#index + 1);
        return { presses, completed: step.time };
    }

    /**
     * What to show now: the pads to press, the next ones filling up, or the
     * button of the page they are on.
     * @param {number} position - Of the song, in ms.
     * @param {number} page - The page on.
     * @param {number} end - Where the song stops or repeats, in ms.
     * @returns {{pad?: number, page?: number, level: number}[]} `level`: from 0 to 1, the moment to press.
     */
    getCues(position, page, end) {
        const cues = new Map(); // pad -> cue: the nearest press of each one
        for (let index = this.#index; index < this.#steps.length; index++) {
            const step = this.#steps[index];
            if (step.time >= end) break;
            if (step.page !== page) {
                const level = getCueLevel(position, step.pageStart - CUE_LEAD_MS, step.pageStart);
                return level < 0 ? [...cues.values()] : [...cues.values(), { page: step.page, level }];
            }
            if (position < step.time - CUE_LEAD_MS) break;
            for (const [pad, { from }] of step.pads) {
                const done = index === this.#index && !this.#missing.has(pad);
                if (!done && !cues.has(pad) && position >= from) cues.set(pad, { pad, level: getCueLevel(position, from, step.time) });
            }
        }
        return [...cues.values()];
    }
}
