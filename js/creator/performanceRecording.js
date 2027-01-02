/**
 * PERFORMANCE RECORDING (creator/performanceRecording.js)
 *
 * The Studio's live test can record the song while it is played. The recording
 * is saved in the project: whoever opens it can watch it in the tutorial, which
 * also plays it back here.
 */

import { confirmDialog } from '../dialog.js';
import { getTranslation, translate } from '../i18n.js';
import { showNotification } from '../notifications.js';
import { buildPerformanceTimeline, countPresses, cutPerformance, formatTime } from '../performanceModel.js';
import { NEW_PERFORMANCE, PerformanceRecorder } from '../performanceRecorder.js';
import { getPadSteps } from '../projectCreatorModel.js';
import { creatorSession } from '../projectCreatorState.js';
import { hasStepContent } from '../projectModel.js';
import { closeTutorial, cueSequencesAt, openTutorial } from '../tutorial.js';
import { listen, setProps } from './dom.js';
import { stopAllDraftPads } from './preview.js';

const CLOCK_REFRESH_MS = 250;

/** @type {PerformanceRecorder|null} The recording in progress. */
let recorder = null;
let clockTimer = null;

export function isRecording() {
    return recorder !== null;
}

/** @param {object[]} events @returns {string} E.g. "3:21, 416 presses". */
function describePerformance(events) {
    return translate('creator.performance.summary', {
        time: formatTime(buildPerformanceTimeline(events).duration),
        presses: countPresses(events)
    });
}

function describeStatus(performance) {
    if (recorder) {
        const time = formatTime(recorder.getTime());
        if (recorder.hasStarted()) return time;
        return recorder.getTime() > 0 ? translate('creator.performance.waitingFrom', { time }) : getTranslation('creator.performance.waiting');
    }
    return performance.length > 0 ? describePerformance(performance) : getTranslation('creator.performance.none');
}

/** Shows the recording in progress, or the one the project holds, in the live toolbar and in the inspector. */
export function renderPerformance() {
    const performance = creatorSession.getDraft()?.performance ?? [];
    const status = describeStatus(performance);
    const record = setProps('studio-record', { textContent: getTranslation(recorder ? 'creator.performance.stop' : 'creator.performance.record') });
    record?.classList.toggle('recording', isRecording());
    setProps('studio-performance-status', { textContent: status });
    const canUse = !isRecording() && performance.length > 0;
    setProps('studio-performance-play', { hidden: !canUse });
    setProps('studio-performance-delete', { hidden: !canUse });
    setProps('creator-performance-status', { textContent: status });
}

/**
 * Starts recording, after asking if something would be replaced.
 * @param {number} [from] - The moment of the project's performance to go on from, in ms.
 */
async function startRecording(from = 0) {
    const { performance } = creatorSession.getDraft();
    const cut = cutPerformance(performance, from);
    // With no press before that moment, it is a new performance, from the first page.
    const start = countPresses(cut.kept) > 0 ? cut : NEW_PERFORMANCE;
    const replaced = countPresses(performance) - countPresses(start.kept);
    const message = start === NEW_PERFORMANCE
        ? getTranslation('creator.performance.confirmReplace')
        : translate('creator.performance.confirmResume', { time: formatTime(start.time), presses: replaced });
    if (replaced > 0 && !(await confirmDialog({
        message,
        confirmLabel: getTranslation('creator.performance.record'),
        cancelLabel: getTranslation('creator.cancel')
    }))) return;
    if (creatorSession.getStudioSubMode() !== 'live') return; // left while the question was open

    closeTutorial();
    stopAllDraftPads();
    recorder = new PerformanceRecorder(start);
    // As the tutorial will play it: on the page, and with every pad on the step, of that moment.
    creatorSession.setActivePageIndex(start.page);
    cueSequencesAt(buildPerformanceTimeline(start.kept), Infinity);
    clockTimer = setInterval(renderPerformance, CLOCK_REFRESH_MS);
    renderPerformance();
}

/** Drops the recording in progress, if any: its project is no longer the one in the Studio. */
export function discardRecording() {
    recorder = null;
    clearInterval(clockTimer);
}

/** Ends the recording in progress, if any, and saves it in the project. */
export function finishRecording() {
    if (!recorder) return;
    const events = recorder.finish();
    discardRecording();
    if (events.length > 0) {
        creatorSession.setPerformance(events);
        showNotification(getTranslation('creator.performance.saved'), 'success', 6000);
    } else {
        renderPerformance();
        showNotification(getTranslation('creator.performance.empty'), 'info');
    }
}

/** A pad was pressed in the live test. Pads that do nothing are not part of the song. */
export function recordPress(index) {
    const plays = getPadSteps(creatorSession.getCurrentPage(), index).some(hasStepContent);
    if (plays) recorder?.press(index);
}

export function recordRelease(index) {
    recorder?.release(index);
}

export function recordPageChange(index) {
    recorder?.changePage(index);
}

async function deletePerformance() {
    if (await confirmDialog({
        message: getTranslation('creator.performance.confirmDelete'),
        confirmLabel: getTranslation('creator.performance.delete'),
        cancelLabel: getTranslation('creator.cancel')
    })) creatorSession.setPerformance([]);
}

/** @param {function(): void} onPlaybackChange - The playback was opened or closed: its controls take the place of the toolbar. */
export function initPerformanceRecordingListeners(onPlaybackChange) {
    listen('studio-performance-play', 'click', () => {
        openTutorial(creatorSession.getDraft().performance, { onClose: onPlaybackChange, onRecordFrom: startRecording });
        onPlaybackChange();
    });
    listen('studio-record', 'click', () => (recorder ? finishRecording() : startRecording()));
    listen('studio-performance-delete', 'click', deletePerformance);
}
