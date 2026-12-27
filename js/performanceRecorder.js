/**
 * PERFORMANCE RECORDER (performanceRecorder.js)
 *
 * Writes down what is played as a performance (see performanceModel.js): the
 * pads, for how long they are held, and the changes of page. The time starts
 * from the first press, so there is no silence at the beginning. It can also go
 * on from a point of an earlier performance (see cutPerformance). It knows
 * nothing of the project: whoever uses it tells it what is pressed.
 */

/** Where a new performance starts from (see cutPerformance). */
export const NEW_PERFORMANCE = Object.freeze({ kept: [], page: 0, time: 0 });

export class PerformanceRecorder {
    #events;
    #heldPresses = new Map(); // pad -> its event, until it is released
    #page;
    /** The time of the first press, in ms. */
    #startTime;
    /** When the first pad was pressed; null until then. */
    #startedAt = null;

    /** @param {{kept: object[], page: number, time: number}} [from] - Where it goes on from; by default, a new performance. */
    constructor({ kept, page, time } = NEW_PERFORMANCE) {
        this.#events = [...kept];
        this.#page = page;
        this.#startTime = time;
    }

    /** @returns {number} The time of the performance, in ms: it stands still until the first press. */
    getTime() {
        return this.#startTime + (this.#startedAt === null ? 0 : Math.round(performance.now() - this.#startedAt));
    }

    hasStarted() {
        return this.#startedAt !== null;
    }

    /** @param {number} pad - Pad index (0-63). */
    press(pad) {
        this.#startedAt ??= performance.now();
        this.release(pad);
        const event = { time: this.getTime(), pad };
        this.#heldPresses.set(pad, event);
        this.#events.push(event);
    }

    /** @param {number} pad - Ignored if it is not being pressed. */
    release(pad) {
        const event = this.#heldPresses.get(pad);
        if (!event) return;
        event.hold = Math.max(1, this.getTime() - event.time);
        this.#heldPresses.delete(pad);
    }

    /** @param {number} page - The page on from now. */
    changePage(page) {
        if (page === this.#page) return;
        this.#page = page;
        // Only the last page chosen before a press matters: it takes the place of the one before.
        const time = this.#events.at(-1)?.page === undefined ? this.getTime() : this.#events.pop().time;
        this.#events.push({ time, page });
    }

    /** @returns {object[]} The performance, with what was kept of the earlier one; empty if no pad was pressed. */
    finish() {
        if (!this.hasStarted()) return [];
        [...this.#heldPresses.keys()].forEach(pad => this.release(pad));
        // A page chosen at the end, without playing on it, is not part of the song.
        if (this.#events.at(-1)?.page !== undefined) this.#events.pop();
        return this.#events;
    }
}
