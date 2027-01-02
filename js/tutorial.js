/**
 * TUTORIAL (tutorial.js)
 *
 * Plays a project by itself, to show how it is played: sounds, lights and
 * changes of page of its recorded performance (see performanceModel.js),
 * with a border on each pad (and page button) that fills up from the bottom and
 * is full at the moment to press it. The learner can also try: then the song
 * waits, at each step, for the right pads (see performancePractice.js). The button that opens it is there
 * only for projects that have a performance. The Studio uses it too, to play
 * back what was recorded: it works on whatever the pads are playing.
 */

import { audioEngine } from './audio.js';
import { getTranslation } from './i18n.js';
import { cancelPadPageChange, changeSoundSet, cuePadStep, getPlayedPage, releasePad, restartPadSequences, setPressObserver, triggerPad } from './interaction.js';
import { stopAllLights } from './lights.js';
import { buildPerformanceTimeline, buildPressCues, CUE_LEAD_MS, formatTime, getCueLevel } from './performanceModel.js';
import { showNotification } from './notifications.js';
import { PerformancePlayer } from './performancePlayer.js';
import { PerformancePractice } from './performancePractice.js';
import { getActiveProject } from './projectState.js';
import { getLightElement, getPadElement } from './webInterface.js';
import { SCENE_BUTTONS_X } from './constants.js';

/** @type {PerformancePlayer|null} The open tutorial. */
let player = null;
/** @type {import('./performanceModel.js').PressCue[]} */
let cues = [];
/** @type {PerformancePractice|null} While the learner tries: the pads are theirs to press. */
let practice = null;
let frame = null;
/** The elements showing a cue. */
let cuedElements = new Set();
/** While the position bar is dragged: whether to go on playing when it is let go. Null otherwise. */
let playAfterSeek = null;
/** @type {{onClose?: function(): void, onRecordFrom?: function(number): void}} */
let hooks = {};

const byId = id => document.getElementById(id);

/** Gives every pad the step it has at a moment of the performance. */
export function cueSequencesAt(timeline, time) {
    restartPadSequences();
    timeline.actions
        .filter(action => action.type === 'press' && action.time < time)
        .forEach(({ page, pad, presses }) => cuePadStep(page, pad, presses + 1));
}

function showPage(page) {
    if (page !== getPlayedPage()) changeSoundSet(page);
}

const playerHandlers = {
    onPage: page => {
        if (!practice) showPage(page);
    },
    onPress: ({ pad, page, presses }) => {
        if (practice) return;
        // The learner may have changed page, or pressed the pad, in the meantime.
        showPage(page);
        cuePadStep(page, pad, presses);
        triggerPad(pad);
    },
    onRelease: pad => {
        if (!practice) releasePad(pad);
    },
    onJump: time => {
        cancelPadPageChange(); // of a press before the jump
        // Also for the learner who plays on from there.
        cueSequencesAt(player.timeline, time);
        practice?.startFrom(time);
        player.waitAt = practice?.getWaitTime() ?? Infinity;
        // The learner starts from the right page, then changes it.
        if (practice) showPage(player.timeline.sections[player.sectionIndex].page);
    },
    onChange: () => {
        renderControls();
        renderMoment();
    }
};

/**
 * The learner pressed a pad. A wrong one sounds as usual, but the song does not go on.
 * While the song plays by itself, the recording alone decides the page.
 * @returns {'stay'|'wait'|undefined} Whether the pad may change the page (see setPressObserver).
 */
function handlePress(pad) {
    if (!player.running) return undefined;
    if (!practice) return 'stay';
    const page = getPlayedPage();
    const press = practice.press(pad, page, player.getPosition());
    if (!press) return 'stay';
    cuePadStep(page, pad, press.presses); // the wrong presses do not count
    if (press.completed === null) return 'wait';
    player.goOn(press.completed, practice.getWaitTime());
    return undefined;
}

/** Lets the learner press the pads, or goes back to playing them, from the moment the song is at. */
function setPractice(enabled) {
    practice = enabled ? new PerformancePractice(player.timeline) : null;
    setPressObserver(player ? handlePress : null);
    if (enabled) showNotification(getTranslation('tutorial.practiceStart'), 'info', 6000);
}

function changeMode() {
    if (!player) return;
    const { running } = player;
    const position = Math.max(0, player.getPosition());
    pauseTutorial();
    setPractice(isPracticeChosen());
    player.seek(position);
    if (running && !player.hasEnded()) player.play();
}

const isPracticeChosen = () => byId('tutorial-mode')?.value === 'practice';

/** Shows the position and the cues of this moment, and again at every frame while playing. */
function renderMoment() {
    cancelAnimationFrame(frame);
    renderClock();
    renderCues();
    if (player.running) frame = requestAnimationFrame(renderMoment);
}

/** @returns {{pad?: number, page?: number, level: number}[]} What to press, or about to be: `level` is 1 at the moment to press. */
function getCuesNow() {
    const position = player.getPosition();
    const { start, end } = player.getRange();
    const currentPage = getPlayedPage();
    if (practice) return practice.getCues(position, currentPage, end);
    return cues
        .filter(cue => position >= cue.from && position < cue.end && cue.time >= start && cue.time < end)
        .filter(cue => cue.page !== currentPage) // already there
        .map(({ pad, page, from, time }) => ({ pad, page, level: getCueLevel(position, from, time) }));
}

/** Draws the cues of this moment (none once the tutorial is closed). */
function renderCues() {
    const shown = new Set();
    if (player) {
        for (const { pad, page, level } of getCuesNow()) {
            const element = pad === undefined ? getLightElement(SCENE_BUTTONS_X, page) : getPadElement(pad);
            if (!element) continue;
            element.classList.add('tutorial-cue');
            element.classList.toggle('tutorial-press', level === 1);
            element.style.setProperty('--cue-level', level.toFixed(3));
            shown.add(element);
        }
    }
    cuedElements.forEach(element => {
        if (shown.has(element)) return;
        element.classList.remove('tutorial-cue', 'tutorial-press');
        element.style.removeProperty('--cue-level');
    });
    cuedElements = shown;
}

function renderClock() {
    const position = Math.max(0, player.getPosition());
    const text = `${formatTime(position)} / ${formatTime(player.timeline.duration)}`;
    const clock = byId('tutorial-clock');
    if (clock && clock.textContent !== text) clock.textContent = text;
    const seekBar = byId('tutorial-seek');
    if (seekBar) {
        seekBar.value = String(position);
        seekBar.setAttribute('aria-valuetext', text);
    }
}

function renderControls() {
    const key = player.running ? 'tutorial.pause' : 'tutorial.play';
    const button = byId('tutorial-play');
    if (button) {
        button.setAttribute('data-i18n', key); // refreshed on a language change
        button.textContent = getTranslation(key);
    }
    const section = byId('tutorial-section');
    if (section) section.value = String(player.sectionIndex);
}

/** One entry for each stay on a page: "4", and "4 (2)" when the song comes back to it. */
function renderSections() {
    byId('tutorial-section')?.replaceChildren(...player.timeline.sections.map(({ page, visit }, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = visit > 1 ? `${page + 1} (${visit})` : String(page + 1);
        return option;
    }));
    renderSeekBar();
}

/** The position bar covers the whole song, with a mark at each change of page. */
function renderSeekBar() {
    const { sections, duration } = player.timeline;
    const seekBar = byId('tutorial-seek');
    if (seekBar) seekBar.max = String(duration);
    byId('tutorial-marks')?.replaceChildren(...sections.slice(1).map(({ start }) => {
        const mark = document.createElement('span');
        mark.style.left = `${start / duration * 100}%`;
        return mark;
    }));
}

/** The position bar is being dragged: silent, but the pads show what is played there. */
function dragSeekBar(time) {
    if (!player) return;
    playAfterSeek ??= player.running;
    player.pause();
    silence();
    player.seek(time);
}

/** The position bar was let go. */
function dropSeekBar() {
    if (playAfterSeek && !player.hasEnded()) player.play();
    playAfterSeek = null;
}

/** Shows the button that opens the tutorial if the active project has a performance, and it is not open yet. */
export function syncTutorialButton() {
    const button = byId('tutorial-open');
    if (button) button.hidden = player !== null || !getActiveProject()?.performance.length;
}

export function isTutorialOpen() {
    return player !== null;
}

/**
 * Opens the controls and starts playing.
 * @param {object[]} [performance] - Of what the pads are playing; by default, of the active project.
 * @param {object} [options]
 * @param {function(): void} [options.onClose] - Called once it is closed.
 * @param {function(number): void} [options.onRecordFrom] - The performance is to be recorded again from
 *   this moment (in ms); without it, the button for it is not there.
 */
export function openTutorial(performance = getActiveProject()?.performance, options = {}) {
    if (player || !performance?.length) return;
    hooks = options;
    const timeline = buildPerformanceTimeline(performance);
    cues = buildPressCues(timeline);
    player = new PerformancePlayer(timeline, playerHandlers, CUE_LEAD_MS);
    player.setSpeed(Number(byId('tutorial-speed')?.value) || 1);
    player.setRepeatSection(Boolean(byId('tutorial-repeat')?.checked));
    setPractice(isPracticeChosen());
    renderSections();
    const record = byId('tutorial-record');
    if (record) record.hidden = !options.onRecordFrom;
    const bar = byId('tutorial-bar');
    if (bar) bar.hidden = false;
    syncTutorialButton();
    silence();
    player.goToSection(0);
    player.play();
}

function silence() {
    audioEngine.stopAllSounds();
    stopAllLights();
}

/** Pauses it, if it is playing: sounds and lights stop with it. */
export function pauseTutorial() {
    if (!player?.running) return;
    player.pause();
    cancelPadPageChange(); // of a chord left incomplete
    silence();
}

/** Closes it, if it is open (also when another project loads or the Studio opens). */
export function closeTutorial() {
    if (!player) return;
    pauseTutorial();
    restartPadSequences();
    player = null;
    setPractice(false);
    playAfterSeek = null;
    renderCues();
    const bar = byId('tutorial-bar');
    if (bar) bar.hidden = true;
    syncTutorialButton();
    hooks.onClose?.();
}

/** Binds the controls. Called once, at startup. */
export function initTutorial() {
    byId('tutorial-open')?.addEventListener('click', () => openTutorial());
    byId('tutorial-close')?.addEventListener('click', closeTutorial);
    byId('tutorial-record')?.addEventListener('click', () => {
        pauseTutorial();
        if (player) hooks.onRecordFrom?.(Math.max(0, player.getPosition()));
    });
    byId('tutorial-play')?.addEventListener('click', () => (player?.running ? pauseTutorial() : player?.play()));
    byId('tutorial-mode')?.addEventListener('change', changeMode);
    byId('tutorial-section')?.addEventListener('change', event => {
        silence();
        player?.goToSection(Number(event.target.value));
    });
    byId('tutorial-seek')?.addEventListener('input', event => dragSeekBar(Number(event.target.value)));
    byId('tutorial-seek')?.addEventListener('change', dropSeekBar);
    byId('tutorial-speed')?.addEventListener('change', event => player?.setSpeed(Number(event.target.value)));
    byId('tutorial-repeat')?.addEventListener('change', event => player?.setRepeatSection(event.target.checked));
}
