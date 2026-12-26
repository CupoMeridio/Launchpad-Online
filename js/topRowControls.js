/**
 * TOP ROW CONTROLS (topRowControls.js)
 *
 * The top row of the Launchpad, on screen and on the hardware, gives each
 * button one fixed function. There are no modes: a button always does the same
 * thing, so nothing depends on a state the player cannot see.
 *
 *   1st-4th (arrows)   drive the project browser while it is open, otherwise the
 *                      side menu while it is open (see sidebarNavigator.js):
 *                      Up / Down move the highlight, Right acts, Left goes back
 *   5th                stop all: every sound and every light (it pauses the tutorial)
 *   6th                open / close the side menu (and the project browser)
 *   8th                restart the sequences: multi-step pads back to their first step
 *
 * The Launchpad Pro MK3 has only Left / Right on its top row (its 3rd and 4th
 * buttons are Session and Note): its Up / Down are the first two buttons of its
 * left column, which do the same as the Up / Down of the other models.
 *
 * Stop, menu and restart stay off (on screen they only carry a tooltip); the
 * arrows light up green, on screen and on the hardware, while the browser or
 * the menu is open, as that is when they do something.
 */

import { audioEngine } from './audio.js';
import { AUTOMAP_BUTTONS_Y, LAUNCHPAD_COLS, LEFT_BUTTONS_X } from './constants.js';
import { getTranslation } from './i18n.js';
import { restartPadSequences } from './interaction.js';
import { getEffectiveModel } from './launchpadView.js';
import { setRestingLight, stopAllLights } from './lights.js';
import { flushPhysicalColors, getActiveDeviceProfile } from './physicalInterface.js';
import {
    closeProjectBrowser,
    isProjectBrowserOpen,
    moveProjectBrowserSelection,
    openProjectBrowserSelection
} from './projectBrowser.js';
import { pauseTutorial } from './tutorial.js';
import {
    activateSidebarFocus,
    backSidebar,
    isSidebarOpen,
    moveSidebarFocus,
    setSidebarOpen
} from './sidebarNavigator.js';

/** Index of each fixed function on the top row (0 = leftmost button). */
export const TOP_ROW = Object.freeze({
    STOP_ALL: 4,
    MENU: 5,
    RESTART_SEQUENCES: 7
});

/**
 * The arrows of the top row, left to right.
 * @param {string} [model] - Launchpad model; defaults to the one on screen.
 * @returns {Array<'up'|'down'|'left'|'right'>}
 */
export function topRowArrows(model = getEffectiveModel()) {
    return model === 'pro-mk3' ? ['left', 'right'] : ['up', 'down', 'left', 'right'];
}

/** The arrows at the top of the Pro MK3 left column (rows 0 and 1). */
const LEFT_COLUMN_ARROWS = Object.freeze(['up', 'down']);

/** What each arrow does, and its tooltip, in what it drives: the browser or the menu. */
const ARROWS = {
    browser: {
        up: { run: () => moveProjectBrowserSelection(-1), titleKey: 'launchpad.top.previous' },
        down: { run: () => moveProjectBrowserSelection(1), titleKey: 'launchpad.top.next' },
        left: { run: () => closeProjectBrowser(), titleKey: 'launchpad.top.close' },
        right: { run: () => openProjectBrowserSelection(), titleKey: 'launchpad.top.open' }
    },
    menu: {
        up: { run: () => moveSidebarFocus(-1), titleKey: 'launchpad.top.menuUp' },
        down: { run: () => moveSidebarFocus(1), titleKey: 'launchpad.top.menuDown' },
        left: { run: () => backSidebar(), titleKey: 'launchpad.top.menuBack' },
        right: { run: () => activateSidebarFocus(), titleKey: 'launchpad.top.menuActivate' }
    }
};

/** What the arrows drive right now: the browser (in front of the menu), the menu, or nothing. */
function arrowTarget() {
    if (isProjectBrowserOpen()) return 'browser';
    return isSidebarOpen() ? 'menu' : null;
}

/**
 * An arrow was pressed (top row, or Pro MK3 left column).
 * @param {'up'|'down'|'left'|'right'} direction
 * @returns {'browser'|'menu'|null} What it drove (null: nothing is open).
 */
function handleArrowPress(direction) {
    const target = arrowTarget();
    if (target) ARROWS[target][direction].run();
    return target;
}

/** The 6th button: opens the menu, or closes it together with the browser. */
function pressMenuButton() {
    if (isProjectBrowserOpen() || isSidebarOpen()) {
        if (isProjectBrowserOpen()) closeProjectBrowser();
        setSidebarOpen(false);
        return 'menu-closed';
    }
    setSidebarOpen(true);
    return 'menu-opened';
}

/**
 * Runs the function of a top-row button.
 * @param {number} index - 0 (leftmost) to 7.
 * @returns {'stop'|'restart'|'menu-opened'|'menu-closed'|'browser'|'menu'|null} What the press did (null: nothing).
 */
export function handleTopRowPress(index) {
    if (index === TOP_ROW.STOP_ALL) {
        pauseTutorial();
        audioEngine.stopAllSounds();
        stopAllLights();
        return 'stop';
    }
    if (index === TOP_ROW.RESTART_SEQUENCES) {
        restartPadSequences();
        return 'restart';
    }
    if (index === TOP_ROW.MENU) return pressMenuButton();
    const direction = topRowArrows()[index];
    return direction ? handleArrowPress(direction) : null;
}

/**
 * Runs the function of a left-column button (only the Pro MK3 has arrows there).
 * @param {number} row - 0 (top) to 7.
 * @returns {'browser'|'menu'|null}
 */
export function handleLeftColumnPress(row) {
    const direction = LEFT_COLUMN_ARROWS[row];
    return direction ? handleArrowPress(direction) : null;
}

/** The fixed functions: unlit, with a tooltip only. */
const FIXED_FUNCTIONS = new Map([
    [TOP_ROW.STOP_ALL, { titleKey: 'launchpad.top.stopAll' }],
    [TOP_ROW.MENU, { titleKey: 'launchpad.top.menu' }],
    [TOP_ROW.RESTART_SEQUENCES, { titleKey: 'launchpad.top.restart' }]
]);

/** An arrow while it drives something: lit (green), with its tooltip; null otherwise. */
function arrowAction(target, direction) {
    return target ? { lit: true, titleKey: ARROWS[target][direction].titleKey } : null;
}

/** The function of each top-row button right now (index -> tooltip, and whether it is lit). */
function topRowActions() {
    const actions = new Map(FIXED_FUNCTIONS);
    const target = arrowTarget();
    topRowArrows().forEach((direction, index) => {
        const action = arrowAction(target, direction);
        if (action) actions.set(index, action);
    });
    return actions;
}

/** Lights (or not) a button on screen and gives it a translated tooltip. */
function paintScreenButton(button, action) {
    if (!button) return;
    if (button.dataset.baseTitle === undefined) button.dataset.baseTitle = button.getAttribute('title') ?? '';
    button.classList.toggle('top-action-arrow', Boolean(action?.lit));
    if (action) {
        button.setAttribute('data-i18n-title', action.titleKey); // refreshed on a language change
        button.title = getTranslation(action.titleKey);
    } else {
        button.removeAttribute('data-i18n-title');
        if (button.dataset.baseTitle) button.title = button.dataset.baseTitle;
        else button.removeAttribute('title');
    }
}

function paintPhysicalButton(position, action) {
    setRestingLight(position, action?.lit ? 'green' : null); // no Launchpad: only remembered
}

/**
 * Lights the arrows that drive something, on screen and on the Launchpad, and
 * turns the other buttons off; gives each button with a function its tooltip.
 * Called at start-up, after the view is re-rendered, after a Launchpad
 * connects and when the browser or the menu opens or closes.
 */
export function syncTopRowLights() {
    const actions = topRowActions();
    for (let index = 0; index < LAUNCHPAD_COLS; index++) {
        const action = actions.get(index);
        paintScreenButton(document.getElementById(`a${index + 1}`), action);
        paintPhysicalButton([index, AUTOMAP_BUTTONS_Y], action);
    }
    // Pro MK3 left-column arrows (the other models have no such buttons: the
    // Pro (2015) has a left column, but no arrows in it).
    const target = arrowTarget();
    const hardwareHasArrows = getActiveDeviceProfile()?.modelType === 'pro-mk3';
    LEFT_COLUMN_ARROWS.forEach((direction, row) => {
        const action = arrowAction(target, direction);
        paintScreenButton(document.getElementById(`l${row + 1}`), action);
        if (hardwareHasArrows) paintPhysicalButton([LEFT_BUTTONS_X, row], action);
    });
    flushPhysicalColors();
}
