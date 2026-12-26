/**
 * TUTORIAL (tutorial.js)
 *
 * Plays the active project by itself, to show how it is played: sounds, lights
 * and changes of page of its recorded performance (see performanceModel.js),
 * with a border on each pad (and page button) that fills up from the bottom and
 * is full at the moment to press it. The button that opens it is there
 * only for projects that have a performance.
 */

import { audioEngine } from './audio.js';
import { getTranslation } from './i18n.js';
import { changeSoundSet, cuePadStep, releasePad, restartPadSequences, triggerPad } from './interaction.js';
import { stopAllLights } from './lights.js';
import { buildPerformanceTimeline, buildPressCues, CUE_LEAD_MS } from './performanceModel.js';
import { PerformancePlayer } from './performancePlayer.js';
import { getActiveProject, getCurrentPage } from './projectState.js';
import { getLightElement, getPadElement } from './webInterface.js';
import { SCENE_BUTTONS_X } from './constants.js';

/** @type {PerformancePlayer|null} The open tutorial. */
let player = null;
/** @type {import('./performanceModel.js').PressCue[]} */
let cues = [];
let frame = null;
/** The elements showing a cue. */
let cuedElements = new Set();
/** While the position bar is dragged: whether to go on playing when it is let go. Null otherwise. */
let playAfterSeek = null;

const byId = id => document.getElementById(id);

const playerHandlers = {
    onPage: page => {
        if (page !== getCurrentPage()) changeSoundSet(page);
    },
    onPress: ({ pad, page, presses }) => {
        // The learner may have changed page, or pressed the pad, in the meantime.
        playerHandlers.onPage(page);
        cuePadStep(page, pad, presses);
        triggerPad(pad);
    },
    onRelease: releasePad,
    onJump: time => {
        // Every pad gets the step it has at that moment, also for the learner who plays on from there.
        restartPadSequences();
        player.timeline.actions
            .filter(action => action.type === 'press' && action.time < time)
            .forEach(({ page, pad, presses }) => cuePadStep(page, pad, presses + 1));
    },
    onChange: () => {
        renderControls();
        renderMoment();
    }
};

/** Shows the position and the cues of this moment, and again at every frame while playing. */
function renderMoment() {
    cancelAnimationFrame(frame);
    renderClock();
    renderCues();
    if (player.running) frame = requestAnimationFrame(renderMoment);
}

/** Draws the cues of this moment (none once the tutorial is closed). */
function renderCues() {
    const shown = new Set();
    if (player) {
        const position = player.getPosition();
        const { start, end } = player.getRange();
        for (const cue of cues) {
            if (position < cue.from || position >= cue.end || cue.time < start || cue.time >= end) continue;
            if (cue.page === getCurrentPage()) continue; // already there
            const element = cue.pad === undefined ? getLightElement(SCENE_BUTTONS_X, cue.page) : getPadElement(cue.pad);
            if (!element) continue;
            const level = Math.min(1, (position - cue.from) / (cue.time - cue.from));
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

/** @returns {string} Milliseconds as m:ss. */
function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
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

/** Opens the controls and starts playing. */
export function openTutorial() {
    const performance = getActiveProject()?.performance;
    if (player || !performance?.length) return;
    const timeline = buildPerformanceTimeline(performance);
    cues = buildPressCues(timeline);
    player = new PerformancePlayer(timeline, playerHandlers, CUE_LEAD_MS);
    player.setSpeed(Number(byId('tutorial-speed')?.value) || 1);
    player.setRepeatSection(Boolean(byId('tutorial-repeat')?.checked));
    renderSections();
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
    silence();
}

/** Closes it, if it is open (also when another project loads or the Studio opens). */
export function closeTutorial() {
    if (!player) return;
    pauseTutorial();
    restartPadSequences();
    player = null;
    playAfterSeek = null;
    renderCues();
    const bar = byId('tutorial-bar');
    if (bar) bar.hidden = true;
    syncTutorialButton();
}

/** Binds the controls. Called once, at startup. */
export function initTutorial() {
    byId('tutorial-open')?.addEventListener('click', openTutorial);
    byId('tutorial-close')?.addEventListener('click', closeTutorial);
    byId('tutorial-play')?.addEventListener('click', () => (player?.running ? pauseTutorial() : player?.play()));
    byId('tutorial-section')?.addEventListener('change', event => {
        silence();
        player?.goToSection(Number(event.target.value));
    });
    byId('tutorial-seek')?.addEventListener('input', event => dragSeekBar(Number(event.target.value)));
    byId('tutorial-seek')?.addEventListener('change', dropSeekBar);
    byId('tutorial-speed')?.addEventListener('change', event => player?.setSpeed(Number(event.target.value)));
    byId('tutorial-repeat')?.addEventListener('change', event => player?.setRepeatSection(event.target.checked));
}
