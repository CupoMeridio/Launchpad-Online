/**
 * PERFORMANCE PLAYER (performancePlayer.js)
 *
 * Runs a performance timeline (see performanceModel.js) in time: play, pause,
 * start from a section or from any moment, repeat a section, speed. It can also
 * wait at a moment until it is told to go on (see performancePractice.js). It only
 * decides when each action happens; what a press does is up to the handlers.
 */

export class PerformancePlayer {
    /**
     * It waits at the beginning of the song: call `goToSection` or `seek` first, then `play`.
     * @param {ReturnType<import('./performanceModel.js').buildPerformanceTimeline>} timeline - With at least one section.
     * @param {object} handlers
     * @param {function(number): void} handlers.onPage - The page changes.
     * @param {function({pad: number, page: number, presses: number}): void} handlers.onPress
     * @param {function(number): void} handlers.onRelease - The pad is released.
     * @param {function(number): void} handlers.onJump - It moved to a moment of the song (in ms).
     * @param {function(): void} handlers.onChange - Started, paused, ended or moved to another section.
     * @param {number} [leadIn] - Least time, in ms of the song, between the start of a section and its first press.
     */
    constructor(timeline, handlers, leadIn = 0) {
        this.timeline = timeline;
        this.handlers = handlers;
        this.leadIn = leadIn;
        this.speed = 1;
        this.repeatSection = false;
        this.running = false;
        this.sectionIndex = 0;
        this.cursor = 0; // the next action to run
        this.rangeStart = 0;
        this.position = 0; // ms of the song, when `anchor` was taken; before the section during a lead-in
        this.anchor = 0;
        this.waitAt = Infinity; // the song stands still from this moment on, in ms
        this.timer = null;
        this.heldPads = new Set();
    }

    /** @returns {number} Where the song is now, in ms (at normal speed). */
    getPosition() {
        const elapsed = this.running ? (performance.now() - this.anchor) * this.speed : 0;
        return Math.min(this.position + elapsed, this.timeline.duration, this.waitAt);
    }

    /** @returns {boolean} */
    hasEnded() {
        return this.getPosition() >= this.timeline.duration;
    }

    /** @returns {{start: number, end: number}} The part of the song that plays without jumps: from where it was last started to where it stops or repeats. */
    getRange() {
        const { sections, duration } = this.timeline;
        return { start: this.rangeStart, end: this.repeatSection ? sections[this.sectionIndex].end : duration };
    }

    /** Starts, or goes on from where it was paused; from the beginning if it had ended. */
    play() {
        if (this.running) return;
        if (this.hasEnded()) this.goToSection(0);
        this.running = true;
        this.anchor = performance.now();
        this.#showPage();
        this.handlers.onChange();
        this.#run();
    }

    pause() {
        if (!this.running) return;
        this.#settle();
        this.running = false;
        clearTimeout(this.timer);
        this.#releaseAll();
        this.handlers.onChange();
    }

    /** @param {number} speed - 1 is the original speed, 0.5 half of it. */
    setSpeed(speed) {
        this.#settle();
        this.speed = speed;
        if (this.running) this.#run();
    }

    /** @param {boolean} repeat - Go back to the start of the section at its end. */
    setRepeatSection(repeat) {
        this.repeatSection = repeat;
        if (this.running) this.#run();
    }

    /**
     * What it waited for happened, maybe a little early: the song goes on from that moment.
     * @param {number} time - In ms.
     * @param {number} waitAt - Where to wait next.
     */
    goOn(time, waitAt) {
        this.position = time;
        this.anchor = performance.now();
        this.waitAt = waitAt;
        if (this.running) this.#run();
    }

    /** Moves to the start of a section, playing or not, leaving the time to see its first press coming. */
    goToSection(index) {
        const { actions, sections } = this.timeline;
        const { start } = sections[index];
        const firstPress = actions.find(action => action.type === 'press' && action.time >= start)?.time ?? Infinity;
        this.#jump(index, start, Math.min(start, firstPress - this.leadIn));
    }

    /**
     * Moves to any moment of the song, playing or not.
     * @param {number} time - In ms.
     */
    seek(time) {
        this.#jump(this.timeline.sections.findLastIndex(section => section.start <= time), time, time);
    }

    /**
     * @param {number} sectionIndex
     * @param {number} time - The song plays from here on...
     * @param {number} position - ...after waiting from here, if it comes before.
     */
    #jump(sectionIndex, time, position) {
        const { actions } = this.timeline;
        this.#releaseAll();
        this.sectionIndex = sectionIndex;
        this.rangeStart = time;
        this.position = position;
        this.anchor = performance.now();
        const next = actions.findIndex(action => action.time >= time);
        this.cursor = next === -1 ? actions.length : next;
        this.#showPage();
        this.handlers.onJump(time);
        this.handlers.onChange();
        if (this.running) this.#run();
    }

    /** Takes note of the time passed so far. */
    #settle() {
        this.position = this.getPosition();
        this.anchor = performance.now();
    }

    #showPage() {
        this.handlers.onPage(this.timeline.sections[this.sectionIndex].page);
    }

    /** Runs the actions due by now, then waits for the next one. */
    #run() {
        clearTimeout(this.timer);
        const { actions } = this.timeline;
        const position = this.getPosition();
        const { end } = this.getRange();

        while (actions[this.cursor]?.time <= position && actions[this.cursor].time < end) {
            this.#runAction(actions[this.cursor++]);
        }
        if (position < end) {
            if (position >= this.waitAt) return; // until goOn
            const next = Math.min(actions[this.cursor]?.time ?? end, end);
            this.timer = setTimeout(() => this.#run(), Math.max(0, (next - position) / this.speed));
        } else if (this.repeatSection) {
            this.goToSection(this.sectionIndex);
        } else {
            this.pause();
        }
    }

    #runAction(action) {
        if (action.type === 'page') {
            this.sectionIndex = action.section;
            this.#showPage();
            this.handlers.onChange();
        } else if (action.type === 'press') {
            this.heldPads.add(action.pad);
            this.handlers.onPress(action);
        } else if (this.heldPads.delete(action.pad)) {
            this.handlers.onRelease(action.pad);
        }
    }

    #releaseAll() {
        this.heldPads.forEach(pad => this.handlers.onRelease(pad));
        this.heldPads.clear();
    }
}
