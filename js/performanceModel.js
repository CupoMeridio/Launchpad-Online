/**
 * PERFORMANCE MODEL (performanceModel.js)
 *
 * A project may hold a recorded performance of the whole song, which the
 * tutorial plays back (see tutorial.js). It is a list of events by time:
 *
 *   performance = [
 *     { time: <ms>, page: <index> },              // the page changes
 *     { time: <ms>, pad: <0-63>, hold: <ms> }     // a pad is pressed (hold is optional)
 *   ]
 *
 * It starts on the first page. Which step a multi-step pad plays is not
 * stored: it follows from how many times the pad was pressed before.
 * Pure functions only: no DOM, timers or audio.
 */

import { LAUNCHPAD_PADS } from './constants.js';

/** How long a pad stays pressed when its event does not say it. */
const DEFAULT_HOLD_MS = 150;
/** What follows the last event, for its sound and light to end. */
export const PERFORMANCE_TAIL_MS = 2000;
/** How long before a press its cue starts to fill, in ms of the song (at half speed it takes twice as long). */
export const CUE_LEAD_MS = 800;

const isTime = value => Number.isFinite(value) && value >= 0;
const isIndex = (value, count) => Number.isInteger(value) && value >= 0 && value < count;

/**
 * @param {*} event
 * @param {number} pageCount - Pages of the project.
 * @returns {string|null} What is wrong with the event, or null.
 */
export function describePerformanceEventError(event, pageCount) {
    if (typeof event !== 'object' || event === null) return 'must be an object';
    if (!isTime(event.time)) return '"time" must be a number of milliseconds, 0 or more';
    const isPress = event.pad !== undefined;
    if (isPress === (event.page !== undefined)) return 'must have either a "pad" or a "page"';
    if (!isPress) return isIndex(event.page, pageCount) ? null : `"page" must be between 0 and ${pageCount - 1}`;
    if (!isIndex(event.pad, LAUNCHPAD_PADS)) return `"pad" must be between 0 and ${LAUNCHPAD_PADS - 1}`;
    return event.hold === undefined || (isTime(event.hold) && event.hold > 0) ? null : '"hold" must be more than 0 milliseconds';
}

/**
 * @param {*} events - The `performance` field of a validated project.
 * @returns {object[]} A copy sorted by time (an absent field is an empty list).
 */
export function normalizePerformance(events) {
    return Array.isArray(events) ? events.map(event => ({ ...event })).sort((a, b) => a.time - b.time) : [];
}

/** @param {number} ms @returns {string} As m:ss. */
export function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** @param {object[]} events @returns {number} How many times a pad is pressed. */
export function countPresses(events) {
    return events.filter(event => event.pad !== undefined).length;
}

/**
 * Where to record a performance again from: the first press from `time` on is
 * the one to replace, so that the new one can take its exact place.
 * @param {object[]} events - Normalized performance.
 * @param {number} time - In ms.
 * @returns {{kept: object[], page: number, time: number}} What comes before
 *   (it stays), the page on at that moment, and when the first new press falls.
 */
export function cutPerformance(events, time) {
    const replaced = events.findIndex(event => event.pad !== undefined && event.time >= time);
    const kept = replaced === -1 ? [...events] : events.slice(0, replaced);
    return {
        kept,
        page: kept.findLast(event => event.page !== undefined)?.page ?? 0,
        time: replaced === -1 ? time : events[replaced].time
    };
}

/**
 * The performance without a page that was removed from the project: what was
 * played on it goes, with its time, and the pages after it shift by one.
 * @param {object[]} events - Normalized performance.
 * @param {number} removedPage
 * @returns {object[]}
 */
export function removePerformancePage(events, removedPage) {
    const kept = [];
    let page = 0;
    let removedSince = page === removedPage ? 0 : null; // when the removed page came on
    let removedTime = 0;
    for (const event of events) {
        if (event.page !== undefined) {
            if (removedSince !== null) removedTime += event.time - removedSince;
            page = event.page;
            removedSince = page === removedPage ? event.time : null;
        }
        if (page === removedPage) continue;
        const moved = { ...event, time: event.time - removedTime };
        if (event.page !== undefined) moved.page = page > removedPage ? page - 1 : page;
        kept.push(moved);
    }
    return countPresses(kept) > 0 ? kept : [];
}

/**
 * @typedef {object} PerformanceAction
 * @property {number} time - In ms.
 * @property {'page'|'press'|'release'} type
 * @property {number} [page] - The new page, or the one a pad is pressed on.
 * @property {number} [section] - 'page': index of the section that starts.
 * @property {number} [pad]
 * @property {number} [presses] - 'press': how many times the pad was pressed before.
 */

/**
 * Turns a performance into the actions to run, and the sections (one for each
 * stay on a page) it can be started from.
 * @param {object[]} events - Normalized performance.
 * @returns {{actions: PerformanceAction[], sections: {page: number, start: number, end: number, visit: number}[], duration: number}}
 *   `visit`: 1 the first time the page is played, 2 the second, and so on.
 */
export function buildPerformanceTimeline(events) {
    const actions = [];
    const sections = [];
    const presses = new Map(); // "page:pad" -> count
    const visits = new Map();
    const lastRelease = new Map(); // pad -> its latest 'release'
    let page = null;

    const enterPage = (nextPage, time) => {
        if (nextPage === page) return;
        page = nextPage;
        if (sections.length > 0) sections.at(-1).end = time;
        visits.set(page, (visits.get(page) ?? 0) + 1);
        sections.push({ page, start: time, end: time, visit: visits.get(page) });
        actions.push({ time, type: 'page', page, section: sections.length - 1 });
    };

    if (events[0]?.page === undefined || events[0].time > 0) enterPage(0, 0);
    for (const event of events) {
        if (event.page !== undefined) {
            enterPage(event.page, event.time);
            continue;
        }
        const { pad, time } = event;
        // A pad pressed again is released first.
        const before = lastRelease.get(pad);
        if (before && before.time > time) before.time = time;

        const key = `${page}:${pad}`;
        const count = presses.get(key) ?? 0;
        presses.set(key, count + 1);
        const release = { time: time + (event.hold ?? DEFAULT_HOLD_MS), type: 'release', pad };
        lastRelease.set(pad, release);
        actions.push({ time, type: 'press', page, pad, presses: count }, release);
    }

    // At the same moment: releases, then the page, then presses.
    const order = { release: 0, page: 1, press: 2 };
    actions.sort((a, b) => a.time - b.time || order[a.type] - order[b.type]);
    const duration = actions.length > 0 ? actions.at(-1).time + PERFORMANCE_TAIL_MS : 0;
    if (sections.length > 0) sections.at(-1).end = duration;
    return { actions, sections, duration };
}

/**
 * @param {number} position - Of the song, in ms.
 * @param {number} from - When the cue starts to fill.
 * @param {number} time - When it is full.
 * @returns {number} How full it is: 1 from the moment to press on, less than 0 before it starts.
 */
export function getCueLevel(position, from, time) {
    return position >= time ? 1 : (position - from) / (time - from);
}

/**
 * @typedef {object} PressCue
 * @property {number} [pad] - The pad to press...
 * @property {number} [page] - ...or the page to change to.
 * @property {number} from - When it starts to fill.
 * @property {number} time - When it is full: the moment to press.
 * @property {number} end - Until when it stays full.
 */

/**
 * The cues that tell in advance what to press: each one fills up until the
 * moment of its press. On a pad pressed again soon, the cue of a press leaves
 * room for the next one, so that every press can be seen.
 * @param {ReturnType<typeof buildPerformanceTimeline>} timeline
 * @returns {PressCue[]}
 */
export function buildPressCues({ actions, sections }) {
    const cues = [];
    const latest = new Map(); // pad -> its latest cue
    for (const action of actions) {
        const { type, pad, time } = action;
        const previous = latest.get(pad);
        if (type === 'press') {
            if (previous) previous.end = Math.min(previous.end, previous.time + (time - previous.time) / 3);
            const cue = { pad, from: Math.max(time - CUE_LEAD_MS, previous?.end ?? -Infinity), time, end: time }; // `end`: set by the release
            latest.set(pad, cue);
            cues.push(cue);
        } else if (type === 'release') {
            previous.end = time;
        }
    }
    sections.slice(1).forEach(({ page, start }) => {
        cues.push({ page, from: start - CUE_LEAD_MS, time: start, end: start + DEFAULT_HOLD_MS });
    });
    return cues;
}
