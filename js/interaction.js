import { audioEngine } from './audio.js';
import { getActiveProject, getCurrentPage, setCurrentPage, isProjectReady } from './projectState.js';
import { triggerAnimation, releaseAnimation, resolveStepLightDuration, setRestingLight } from './lights.js';
import { flushPhysicalColors } from './physicalInterface.js';
import { getPadElement, updatePageButtonHighlight } from './webInterface.js';
import { debug, logger } from './logger.js';
import { createPadStep } from './projectModel.js';
import { SETTINGS_KEYS, getSwitchSetting } from './settings.js';
import {
    CHORD_WINDOW_MS,
    LAUNCHPAD_COLS,
    SCENE_BUTTONS_X,
    ERROR_SHAKE_DURATION_MS,
    TOTAL_PAGES
} from './constants.js';

/** @typedef {import('./projectModel.js').PadStep} PadStep */

/**
 * What a pad press should play, as resolved by a pad source.
 * @typedef {object} PadPlayback
 * @property {PadStep} step - The step to play (sound and/or light).
 * @property {number} stepIndex - Index of `step` within the pad's steps.
 * @property {number} totalSteps - Number of steps of the pad (>= 1).
 * @property {string} soundKey - Audio engine key: re-pressing the pad restarts its sound.
 * @property {string|null} counterKey - Round-robin cursor key, or null to keep the cursor
 *   still: the pad is tried out, not played, so it does not change the page either.
 */

/**
 * Provider of pad behaviour. The performance project is the default source;
 * the Studio Creator registers its own while editing.
 * @typedef {object} PadSource
 * @property {function(number): (PadPlayback|null)} getPadPlayback - Resolves the playback for a pad index (0-63).
 * @property {function(number): void} [onPadPress] - Notified before a pad plays.
 * @property {function(number): void} [onPadRelease] - Notified when a pad is released (also if it was not pressed).
 * @property {function(number, number): boolean} [onSideButtonPress] - A button around the grid was
 *   pressed, at (x, y): returns true to take the press (e.g. painting a frame), so the button
 *   does not do its own function (page, top row).
 * @property {function(number, number): void} [onPadDrag] - The pointer, still pressed, moved onto
 *   another pad or button around the grid, at (x, y) (e.g. painting a stroke). Without it,
 *   dragging does nothing.
 * @property {function(): void} [onDragEnd] - The press that started a drag ended.
 * @property {function(): number} [getPage] - The page on, when the source has its own pages.
 * @property {function(number): void} [onPageChange] - Handles page buttons (replaces project paging).
 */

/** Position ("x,y") under a pressed pointer (mouse button or touch), or null when nothing is pressed. */
let dragPosition = null;
let shakeTimeoutId = null; // Track error shake timeout to prevent stacking
/** The page the last pads pressed lead to, until it comes on; its timer starts when their chord is complete. */
let pendingPage = null;
let pageChangeTimeoutId = null;

/** A pad with no steps still gives press feedback, it just plays nothing. */
const EMPTY_STEP = Object.freeze(createPadStep());

let currentPadSource = null;
const padStepCounters = new Map();
const activePressAnimations = new Map();
/**
 * Forgets what was pressed so far (e.g. on project load): the steps the pads
 * are on, the lights being held and a page change still to happen.
 */
export function resetPadStepCounters() {
    restartPadSequences();
    activePressAnimations.clear();
    cancelPadPageChange();
}

/**
 * Puts every multi-step pad back on its first step (the "restart sequences"
 * button). Pads being held keep their press state, so their release still
 * turns their light off.
 */
export function restartPadSequences() {
    padStepCounters.clear();
}

/** Functions of the top-row buttons (see topRowControls.js), registered by app.js. */
let topRowHandlers = null;

/**
 * @param {{press: function(number): *, pressLeft?: function(number): *, sync: function(): void}|null} handlers
 */
export function setTopRowHandlers(handlers) {
    topRowHandlers = handlers;
}

/**
 * A top-row button was pressed, on screen or on the Launchpad.
 * @param {number} index - 0 (leftmost) to 7.
 */
export function pressTopRowButton(index) {
    topRowHandlers?.press(index);
}

/**
 * A left-column button was pressed (only the Pro MK3 has one, with Up / Down
 * at the top), on screen or on the Launchpad.
 * @param {number} row - 0 (top) to 7.
 */
export function pressLeftColumnButton(row) {
    topRowHandlers?.pressLeft?.(row);
}

/** Re-applies the top-row lights (after a re-render or a reconnection). */
export function syncTopRowButtons() {
    topRowHandlers?.sync();
}

/**
 * Registers an active pad source (e.g. Studio Creator).
 * Pass null to revert to the performance project.
 * @param {PadSource|null} provider
 */
export function setPadSource(provider) {
    cancelPadPageChange();
    currentPadSource = provider;
}

export function getPadSource() {
    return currentPadSource;
}

/** Told of every pad pressed, before it plays (see setPressObserver). */
let pressObserver = null;

/**
 * Lets the tutorial follow what the learner presses, whatever the pad source is.
 * @param {(function(number): ('stay'|'wait'|void))|null} observer - Receives the pad index (0-63).
 *   It may return 'stay' if that press must not change the page, or 'wait' if other pads must
 *   be pressed on this page first: the change then comes with the first press that says neither.
 */
export function setPressObserver(observer) {
    cancelPadPageChange();
    pressObserver = observer;
}

/**
 * Reads a pad's round-robin step cursor without advancing it.
 * Letting the pad source read (but never mutate) the cursor keeps the
 * advancement in a single place: `triggerPad`.
 * @param {string} counterKey
 * @returns {number}
 */
export function getPadStepCursor(counterKey) {
    return padStepCounters.get(counterKey) || 0;
}

/**
 * Sets the step a pad plays next.
 * @param {number} page
 * @param {number} index - Pad index (0-63).
 * @param {number} presses - How many times it was pressed before (past the last step it starts again).
 */
export function cuePadStep(page, index, presses) {
    padStepCounters.set(`${page}:${index}`, presses);
}

/**
 * Default pad source: the active performance project.
 * @param {number} index - Pad index (0-63).
 * @returns {PadPlayback|null}
 */
function getProjectPadPlayback(index) {
    const active = getActiveProject();
    const page = getCurrentPage();
    if (!active || page === null) return null;

    const steps = active.pages[page]?.[index] || [];
    const soundKey = `project:${page}:${index}`;
    if (steps.length === 0) {
        return { step: EMPTY_STEP, stepIndex: 0, totalSteps: 1, soundKey, counterKey: null };
    }

    const counterKey = `${page}:${index}`;
    const stepIndex = getPadStepCursor(counterKey) % steps.length;
    return {
        step: steps[stepIndex],
        stepIndex,
        totalSteps: steps.length,
        soundKey,
        counterKey
    };
}

/** Forgets the page change of the last pads pressed, if it has not happened yet. */
export function cancelPadPageChange() {
    clearTimeout(pageChangeTimeoutId);
    pageChangeTimeoutId = null;
    pendingPage = null;
}

/**
 * Goes to the page a pad leads to, unless turned off in the options. Not at
 * once: the other pads of the same chord must still play from this page.
 * @param {number|null} page - Null if the pad leads to none.
 * @param {boolean} wait - Whether the chord still misses some pads (see setPressObserver).
 */
function followPageChange(page, wait) {
    if (page !== null && getSwitchSetting(SETTINGS_KEYS.AUTO_PAGE_CHANGE)) pendingPage = page;
    if (pendingPage === null || wait || pageChangeTimeoutId !== null) return;
    pageChangeTimeoutId = setTimeout(() => {
        const nextPage = pendingPage;
        cancelPadPageChange();
        if (nextPage !== getPlayedPage()) changeSoundSet(nextPage);
    }, CHORD_WINDOW_MS);
}

/**
 * Activates a pad programmatically (e.g., via MIDI input or click).
 * @param {number} index - The index of the pad to activate (0-63).
 */
export function triggerPad(index) {
    const pad = getPadElement(index);
    if (!pad) return;

    currentPadSource?.onPadPress?.(index);
    const verdict = pressObserver?.(index);

    const playback = currentPadSource ? currentPadSource.getPadPlayback(index) : getProjectPadPlayback(index);
    if (!playback) return;

    const { step } = playback;
    const soundDuration = step.buffer ? audioEngine.playBuffer(step.buffer, playback.soundKey) : 0;

    if (step.light) {
        const x = index % LAUNCHPAD_COLS;
        const y = Math.floor(index / LAUNCHPAD_COLS);
        triggerAnimation(step.light, x, y, resolveStepLightDuration(step, soundDuration));
        activePressAnimations.set(index, step.light);
    } else {
        activePressAnimations.delete(index);
    }

    // Advance the round-robin step cursor here, and only here, for every pad
    // source (performance project and Studio Creator live preview alike).
    // Advancing while *reading* the playback would double-count whenever the pad
    // is released without an active animation (e.g. a step with no light).
    if (playback.counterKey && playback.totalSteps > 1) {
        padStepCounters.set(playback.counterKey, (playback.stepIndex + 1) % playback.totalSteps);
    }

    if (verdict !== 'stay') followPageChange(playback.counterKey ? step.pageChange : null, verdict === 'wait');

    pad.classList.add('pressed'); // no colour: only lights colour a pad
}

/**
 * Deactivates a pad programmatically (e.g., via MIDI input or mouse release).
 * @param {number} index - The index of the pad to deactivate (0-63).
 */
export function releasePad(index) {
    const pad = getPadElement(index);
    if (!pad) return;

    currentPadSource?.onPadRelease?.(index);

    const animationName = activePressAnimations.get(index);
    activePressAnimations.delete(index);

    if (animationName) {
        const x = index % LAUNCHPAD_COLS;
        const y = Math.floor(index / LAUNCHPAD_COLS);
        releaseAnimation(animationName, x, y);
    }

    pad.classList.remove('pressed');
}

/**
 * @returns {[number, number]|null} The position of the virtual pad, or of the
 *   button around the grid, that `element` is inside.
 */
function positionOf(element) {
    const target = element?.closest?.('.grid-item, [data-led]');
    if (!target) return null;
    if (target.dataset.index !== undefined) {
        const index = parseInt(target.dataset.index, 10);
        return [index % LAUNCHPAD_COLS, Math.floor(index / LAUNCHPAD_COLS)];
    }
    return target.dataset.led.split(',').map(Number);
}

/** The pressed pointer reached a position: tell the pad source once per new one. */
function dragOver(position) {
    const key = position?.join(',');
    if (dragPosition === null || !key || key === dragPosition) return;
    dragPosition = key;
    currentPadSource?.onPadDrag?.(position[0], position[1]);
}

function endDrag() {
    if (dragPosition === null) return;
    dragPosition = null;
    currentPadSource?.onDragEnd?.();
}

/**
 * A button around the grid was pressed, on screen or on the Launchpad: the pad
 * source may take the press (see PadSource.onSideButtonPress).
 * @param {number} x
 * @param {number} y
 * @returns {boolean} True if it took it; otherwise the button does its own function.
 */
export function claimSideButtonPress(x, y) {
    return Boolean(currentPadSource?.onSideButtonPress?.(x, y));
}

/**
 * Dragging across pads with the button (or finger) down. Only pad sources that
 * implement onPadDrag react, so performance mode is unaffected.
 * @param {HTMLElement} launchpad
 */
function initPadDrag(launchpad) {
    launchpad.addEventListener('mouseover', (e) => {
        if (e.buttons === 1) dragOver(positionOf(e.target));
    });
    launchpad.addEventListener('touchmove', (e) => {
        const touch = e.touches[0];
        if (touch) dragOver(positionOf(document.elementFromPoint(touch.clientX, touch.clientY)));
    }, { passive: true });
    // Released anywhere, even outside the Launchpad.
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('touchend', endDrag);
    window.addEventListener('touchcancel', endDrag);
}

/**
 * Initializes interaction listeners for the grid pads using event delegation.
 * Called once, at startup.
 */
export function initInteraction() {
    const launchpad = document.getElementById('Launchpad');
    if (!launchpad) return;

    // Handle Press (mousedown and touchstart)
    const handlePress = (e) => {
        if (e.type === 'touchstart') {
            e.preventDefault(); // Prevent default behavior for touch events
        }

        const target = e.target.closest('.grid-item, .grid-item-menu, .grid-item-pro-left, [data-led]');
        if (!target) return;
        const position = positionOf(target);

        if (target.dataset.index !== undefined) {
            dragPosition = position.join(',');
            triggerPad(parseInt(target.dataset.index, 10));
        } else if (target.dataset.led !== undefined && claimSideButtonPress(...position)) {
            dragPosition = position.join(','); // e.g. a stroke painted from a button around the grid
        } else if (target.dataset.page !== undefined) {
            changeSoundSet(parseInt(target.dataset.page, 10));
        } else {
            // Top row a1 (leftmost) to a8, on every model; left column l1 (top) to l8, Pro MK3 only.
            const [, row, number] = /^([al])([1-8])$/.exec(target.id || '') ?? [];
            if (row === 'a') pressTopRowButton(Number(number) - 1);
            if (row === 'l') pressLeftColumnButton(Number(number) - 1);
        }
    };

    // Handle Release (mouseup, touchend, touchcancel)
    const handleRelease = (e) => {
        const target = e.target.closest('.grid-item');
        if (target && target.dataset.index !== undefined) {
            releasePad(parseInt(target.dataset.index, 10));
        }
    };

    // Moving the cursor out of a pad while pressing it releases it. Without the button
    // down the mouse has nothing to release: the pad may be held on the Launchpad.
    const handleMouseOut = (e) => {
        if (!(e.buttons & 1)) return;
        const pad = e.target.closest('.grid-item');
        if (pad && !pad.contains(e.relatedTarget) && pad.dataset.index !== undefined) {
            releasePad(parseInt(pad.dataset.index, 10));
        }
    };

    // Add delegated listeners to the Launchpad container using tracked event system
    launchpad.addEventListener('mousedown', handlePress);
    launchpad.addEventListener('touchstart', handlePress, { passive: false });

    launchpad.addEventListener('mouseup', handleRelease);
    launchpad.addEventListener('touchend', handleRelease);
    launchpad.addEventListener('touchcancel', handleRelease);

    launchpad.addEventListener('mouseout', handleMouseOut);
    initPadDrag(launchpad);

    window.addEventListener('launchpad-view-changed', () => {
        syncTopRowButtons();
        syncPerformancePageButtons();
    });

    debug("[Interaction] Interaction listeners initialized");
}

/**
 * Shows which page is active on the page buttons (the scene buttons on the
 * right, x = SCENE_BUTTONS_X): highlighted on screen, orange on the Launchpad.
 * Used for the performance project and, while editing, the Studio Creator draft.
 * @param {number} pageIndex
 */
export function showActivePage(pageIndex) {
    updatePageButtonHighlight(pageIndex);
    for (let page = 0; page < TOTAL_PAGES; page++) {
        setRestingLight([SCENE_BUTTONS_X, page], page === pageIndex ? 'orange' : null);
    }
    flushPhysicalColors(); // no Launchpad: does nothing
}

/**
 * Shows the active performance page on the page buttons. Does nothing while
 * the Studio Creator (or another pad source) owns them, or before any project.
 * @param {number|null} [pageIndex]
 */
export function syncPerformancePageButtons(pageIndex = getCurrentPage()) {
    if (currentPadSource || pageIndex === null) return;
    showActivePage(pageIndex);
}

/** @returns {number|null} The page the pads play from: of the pad source, or of the active project. */
export function getPlayedPage() {
    return currentPadSource?.getPage ? currentPadSource.getPage() : getCurrentPage();
}

/**
 * Changes the current sound page.
 * 
 * IMPORTANT: Pages are PROJECT-DEPENDENT
 * The number of pages varies per project: typically 0-7, but determined by project.pages.length.
 * This function requires the project to be loaded and includes validation.
 * Invalid page selection triggers ERROR-SHAKE feedback for user awareness.
 * 
 * @param {number} index - The index of the page to load (0 to project.pages.length-1).
 */
export function changeSoundSet(index) {
    cancelPadPageChange(); // a page chosen meanwhile wins
    if (currentPadSource?.onPageChange) {
        currentPadSource.onPageChange(index);
        return;
    }

    if (!isProjectReady()) {
        logger.warn('[Interaction] Cannot change sound set: Project not ready');
        return;
    }

    const active = getActiveProject();
    if (active && index < active.project.pages.length) {
        if (index !== getCurrentPage()) debug(`Page changed: ${index}`);
        setCurrentPage(index);
        syncPerformancePageButtons(index);
    } else {
        const launchpadElement = document.getElementById('Launchpad');
        if (launchpadElement) {
            // Cancel any previous shake timeout to prevent stacking
            // This prevents memory leak when user repeatedly clicks invalid pages
            if (shakeTimeoutId !== null) {
                clearTimeout(shakeTimeoutId);
            }
            
            launchpadElement.classList.add('error-shake');
            shakeTimeoutId = setTimeout(() => {
                launchpadElement.classList.remove('error-shake');
                shakeTimeoutId = null;
            }, ERROR_SHAKE_DURATION_MS);
        }
    }
}
