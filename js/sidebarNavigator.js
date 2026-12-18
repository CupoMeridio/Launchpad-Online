/**
 * SIDEBAR NAVIGATOR (sidebarNavigator.js)
 *
 * Opens and closes the side menu (☰) and lets the Launchpad arrows drive it,
 * the way a hardware synth menu works:
 *
 *   Up / Down   move the highlight over the visible controls, top to bottom;
 *               on a slider being edited they raise / lower its value
 *   Right       acts on the highlighted control: presses a button (opens a
 *               section, picks an option, switches a tab), ticks a checkbox,
 *               moves a drop-down list to its next entry, or starts editing a slider
 *   Left        goes back: stops editing the slider, otherwise closes the section
 *               the highlight is in, otherwise closes the menu
 *
 * A MIDI message is not a user gesture, so the browser refuses to open file
 * pickers and colour pickers from the Launchpad: those controls (and the
 * number boxes, which mirror their sliders) are skipped.
 *
 * Whether the menu is open is the `.sidebar-open` class on `.layout`; every
 * change made here announces itself with a 'sidebar-change' window event, so
 * the Launchpad can light its arrows. The highlighted control carries the
 * 'launchpad-focus' class, a slider being edited also 'launchpad-editing'.
 */

/** Controls the Launchpad can reach, in page order. */
const NAVIGABLE_SELECTOR = 'button, select, input';

/** Inputs the Launchpad cannot use: pickers need a click, number boxes mirror a slider. */
const SKIPPED_INPUT_TYPES = new Set(['file', 'color', 'number', 'hidden']);

/** Slider steps per full range: a press moves it by 1/20 (at least one step). */
const SLIDER_PRESSES_PER_RANGE = 20;

let focused = null;
let editing = false;

const layout = () => document.querySelector('.layout');
const sidebar = () => document.querySelector('.sidebar');

/** @returns {boolean} Whether the side menu is open. */
export function isSidebarOpen() {
    return !!layout()?.classList.contains('sidebar-open');
}

function announce(open) {
    window.dispatchEvent(new CustomEvent('sidebar-change', { detail: { open } }));
}

/**
 * Opens or closes the side menu. Closing it also drops the Launchpad highlight.
 * @param {boolean} open
 */
export function setSidebarOpen(open) {
    const element = layout();
    if (!element || isSidebarOpen() === open) return;
    element.classList.toggle('sidebar-open', open);
    if (!open) setFocus(null);
    announce(open);
}

/** Opens the side menu if it is closed, closes it if it is open (the ☰ button). */
export function toggleSidebar() {
    setSidebarOpen(!isSidebarOpen());
}

function setFocus(element) {
    focused?.classList.remove('launchpad-focus', 'launchpad-editing');
    focused = element;
    editing = false;
    if (!element) return;
    element.classList.add('launchpad-focus');
    element.scrollIntoView?.({ block: 'nearest' });
}

function isNavigable(element) {
    if (element.disabled || element.dataset.launchpadSkip !== undefined) return false;
    if (element.tagName === 'INPUT' && SKIPPED_INPUT_TYPES.has(element.type)) return false;
    // A closed section is squeezed to max-height 0 (for its opening animation),
    // which checkVisibility() still counts as visible: check it by its class.
    const section = element.closest('.menu-dropdown');
    if (section && !section.classList.contains('open')) return false;
    // Anything else hidden: inactive tabs, groups shown only when a box is ticked...
    return element.checkVisibility();
}

/** @returns {HTMLElement[]} The controls the Launchpad can reach right now, in page order. */
export function navigableSidebarControls() {
    const root = sidebar();
    return root ? [...root.querySelectorAll(NAVIGABLE_SELECTOR)].filter(isNavigable) : [];
}

/**
 * The highlighted control, or where the highlight should go back to when its
 * control was hidden meanwhile (e.g. its section closed with the mouse).
 */
function currentFocus(controls) {
    if (!focused || controls.includes(focused)) return focused;
    const title = sectionTitleOf(focused);
    setFocus(title && controls.includes(title) ? title : null);
    return focused;
}

/** The button that opens / closes the menu section holding `element` (or the section itself). */
export function sectionTitleOf(element) {
    return element.closest('.menu-item')?.querySelector('.menu-toggle') ?? null;
}

function isSlider(element) {
    return element.tagName === 'INPUT' && element.type === 'range';
}

function decimalsOf(step) {
    const text = String(step);
    return text.includes('.') ? text.length - text.indexOf('.') - 1 : 0;
}

/** Moves a slider by one Launchpad press, as if dragged and released. */
function nudgeSlider(slider, direction) {
    const min = Number(slider.min || 0);
    const max = Number(slider.max || 100);
    const step = Number(slider.step) || 1;
    const press = Math.max(step, Math.round((max - min) / SLIDER_PRESSES_PER_RANGE / step) * step);
    const next = Math.min(max, Math.max(min, Number(slider.value) + direction * press));
    slider.value = next.toFixed(decimalsOf(step));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Moves a drop-down list to its next enabled entry (wrapping around). */
function selectNextOption(select) {
    const options = [...select.options];
    for (let offset = 1; offset <= options.length; offset++) {
        const index = (select.selectedIndex + offset) % options.length;
        if (!options[index].disabled) {
            select.selectedIndex = index;
            break;
        }
    }
    select.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * Up / Down: moves the highlight (the first press highlights the first
 * control), or changes the value of the slider being edited.
 * @param {number} delta - -1 for Up, +1 for Down.
 * @returns {HTMLElement|null} The highlighted control.
 */
export function moveSidebarFocus(delta) {
    const controls = navigableSidebarControls();
    const current = currentFocus(controls);
    if (current && editing) {
        nudgeSlider(current, -delta); // Up raises the value
        return current;
    }
    if (controls.length === 0) return null;
    const index = current ? controls.indexOf(current) + delta : 0;
    setFocus(controls[Math.max(0, Math.min(controls.length - 1, index))]);
    return focused;
}

/**
 * Right: acts on the highlighted control (highlights the first one if none is).
 * @returns {HTMLElement|null} The control acted on.
 */
export function activateSidebarFocus() {
    const controls = navigableSidebarControls();
    const current = currentFocus(controls);
    if (!current) return moveSidebarFocus(1);
    if (isSlider(current)) {
        editing = true;
        current.classList.add('launchpad-editing');
    } else if (current.tagName === 'SELECT') {
        selectNextOption(current);
    } else {
        current.click(); // buttons and checkboxes, exactly like a click
    }
    return current;
}

/**
 * Left: stops editing the slider, otherwise closes the section holding the
 * highlight (which moves to its title), otherwise closes the menu.
 * @returns {'stop-editing'|'close-section'|'close-menu'}
 */
export function backSidebar() {
    const current = currentFocus(navigableSidebarControls());
    if (current && editing) {
        editing = false;
        current.classList.remove('launchpad-editing');
        return 'stop-editing';
    }
    const title = current?.closest('.menu-dropdown.open') ? sectionTitleOf(current) : null;
    if (title) {
        title.click(); // the sidebar's own handler closes the section
        setFocus(title);
        return 'close-section';
    }
    setSidebarOpen(false);
    return 'close-menu';
}
