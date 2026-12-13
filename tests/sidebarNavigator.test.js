/**
 * The side menu driven by the Launchpad arrows (js/sidebarNavigator.js):
 * Up / Down move a highlight over the visible controls, Right acts on it,
 * Left goes back (slider editing, then section, then menu).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, installBrowserStubs } from './helpers/browserStubs.js';

const { layout, sidebar, windowEvents } = installBrowserStubs();

const {
    isSidebarOpen,
    setSidebarOpen,
    toggleSidebar,
    moveSidebarFocus,
    activateSidebarFocus,
    backSidebar,
    navigableSidebarControls
} = await import('../js/sidebarNavigator.js');

/**
 * checkVisibility() as Chrome answers it with the page's CSS: inactive tabs
 * (display: none) and hidden groups are not shown; a closed section is, since
 * it is only squeezed to max-height 0.
 */
function isShown(element) {
    for (let node = element; node; node = node.parentElement) {
        if (node.hidden) return false;
        if (node.classList.contains('customization-tab-panel') && !node.classList.contains('active')) return false;
    }
    return true;
}

function control(tag, props = {}, attributes = {}) {
    const element = createElement(tag, { id: props.id || '', className: props.className || '', dataset: props.dataset || {} });
    element.checkVisibility = () => isShown(element);
    Object.assign(element, props);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    return element;
}

/** A menu section whose title button opens / closes it, like ui.js does. */
function section(name, children) {
    const item = createElement('div', { className: 'menu-item' });
    const toggle = item.appendChild(control('button', { id: `${name}-toggle`, className: 'menu-toggle' }));
    const dropdown = item.appendChild(createElement('div', { id: `${name}-menu`, className: 'menu-dropdown' }));
    dropdown.append(...children);
    toggle.addEventListener('click', () => dropdown.classList.toggle('open'));
    item.querySelector = selector => (selector === '.menu-toggle' ? toggle : null);
    return { item, toggle, dropdown };
}

const changes = [];
const recordChanges = element => {
    element.addEventListener('input', () => changes.push(`${element.id} input ${element.value}`));
    element.addEventListener('change', () => changes.push(`${element.id} change ${element.value}`));
    return element;
};

// --- A menu shaped like the real one -----------------------------------------
const languageOptions = ['it', 'en', 'es'].map(value => ({ value, disabled: false }));
const language = recordChanges(control('select', { id: 'language-select', options: languageOptions, selectedIndex: 0 }));
Object.defineProperty(language, 'value', { get: () => languageOptions[language.selectedIndex].value });
const languageSection = section('language', [language]);

const projectsItem = createElement('div', { className: 'menu-item' });
const openBrowser = projectsItem.appendChild(control('button', { id: 'open-project-browser', className: 'menu-toggle' }));

const stickers = control('input', { id: 'toggle-stickers', type: 'checkbox', checked: false });
stickers.addEventListener('click', () => { stickers.checked = !stickers.checked; });
const size = recordChanges(control('input', { id: 'size-slider', type: 'range', min: '50', max: '140', step: '1', value: '100' }));
const alpha = recordChanges(control('input', { id: 'alpha-slider', type: 'range', min: '0', max: '1', step: '0.05', value: '0.6' }));
const launchpadPanel = createElement('div', { className: 'customization-tab-panel active' });
launchpadPanel.append(
    stickers,
    size,
    control('input', { id: 'size-input', type: 'number' }),
    control('input', { id: 'accent-picker', type: 'color' }),
    control('button', { id: 'logo-file-trigger', dataset: { launchpadSkip: '' } }),
    control('button', { id: 'disabled-button', disabled: true }),
    alpha
);
const backgroundPanel = createElement('div', { className: 'customization-tab-panel' });
backgroundPanel.append(control('button', { id: 'background-option' }));
const hiddenGroup = createElement('div');
hiddenGroup.hidden = true;
hiddenGroup.append(control('button', { id: 'hidden-button' }));
const tab = control('button', { id: 'tab-background', className: 'customization-tab' });
const customization = section('customization', [tab, launchpadPanel, backgroundPanel, hiddenGroup]);

sidebar.append(languageSection.item, projectsItem, customization.item);
sidebar.querySelectorAll = () => {
    const all = [];
    const walk = node => node.children.forEach(child => { all.push(child); walk(child); });
    walk(sidebar);
    return all.filter(element => ['BUTTON', 'SELECT', 'INPUT'].includes(element.tagName));
};

const ids = () => navigableSidebarControls().map(element => element.id);
const focusedId = () => navigableSidebarControls().find(element => element.classList.contains('launchpad-focus'))?.id
    ?? (customization.toggle.classList.contains('launchpad-focus') ? customization.toggle.id : null);

function reset() {
    setSidebarOpen(false);
    languageSection.dropdown.classList.remove('open');
    customization.dropdown.classList.remove('open');
    changes.length = 0;
}

test('the menu opens and closes, and says so', () => {
    reset();
    windowEvents.length = 0;
    setSidebarOpen(true);
    assert.equal(isSidebarOpen(), true);
    assert.equal(layout.classList.contains('sidebar-open'), true);
    setSidebarOpen(true);
    toggleSidebar();
    assert.equal(isSidebarOpen(), false);
    setSidebarOpen(false); // e.g. the Studio Creator opening with the menu already closed
    assert.deepEqual(windowEvents.filter(e => e.type === 'sidebar-change').map(e => e.detail.open), [true, false],
        'one event per real change, none when nothing changes');
});

test('Up / Down move over the visible controls only, and stop at the ends', () => {
    reset();
    setSidebarOpen(true);
    assert.deepEqual(ids(), ['language-toggle', 'open-project-browser', 'customization-toggle'], 'closed sections hide their controls');
    assert.equal(moveSidebarFocus(1).id, 'language-toggle', 'the first press highlights the first control');
    assert.equal(moveSidebarFocus(1).id, 'open-project-browser');
    assert.equal(moveSidebarFocus(1).id, 'customization-toggle');
    assert.equal(moveSidebarFocus(1).id, 'customization-toggle', 'stops at the last one');
    assert.equal(moveSidebarFocus(-1).id, 'open-project-browser');
    assert.equal(openBrowser.classList.contains('launchpad-focus'), true, 'one highlight at a time');
    assert.equal(customization.toggle.classList.contains('launchpad-focus'), false);
});

test('Right opens a section; inside it pickers, number boxes, hidden and disabled controls are skipped', () => {
    reset();
    setSidebarOpen(true);
    moveSidebarFocus(1); moveSidebarFocus(1); moveSidebarFocus(1); // customization
    assert.equal(activateSidebarFocus().id, 'customization-toggle');
    assert.equal(customization.dropdown.classList.contains('open'), true, 'pressed like a click');
    assert.deepEqual(ids(), ['language-toggle', 'open-project-browser', 'customization-toggle',
        'tab-background', 'toggle-stickers', 'size-slider', 'alpha-slider'], 'only the active tab, nothing the browser cannot open');
    assert.equal(moveSidebarFocus(1).id, 'tab-background', 'Down goes into the section');
});

test('Right ticks a checkbox and moves a drop-down list to its next entry', () => {
    reset();
    setSidebarOpen(true);
    moveSidebarFocus(1);
    activateSidebarFocus(); // open the language section
    assert.equal(moveSidebarFocus(1).id, 'language-select');
    activateSidebarFocus();
    activateSidebarFocus();
    assert.equal(language.value, 'es');
    activateSidebarFocus();
    assert.equal(language.value, 'it', 'wraps around');
    assert.deepEqual(changes, ['language-select change en', 'language-select change es', 'language-select change it']);

    backSidebar(); // close the language section
    moveSidebarFocus(1); moveSidebarFocus(1);
    activateSidebarFocus(); // open customization
    moveSidebarFocus(1); moveSidebarFocus(1);
    activateSidebarFocus();
    assert.equal(stickers.checked, true);
    activateSidebarFocus();
    assert.equal(stickers.checked, false);
});

test('a slider is edited with Up / Down after Right, by 1/20 of its range, and Left stops editing', () => {
    reset();
    setSidebarOpen(true);
    moveSidebarFocus(1); moveSidebarFocus(1); moveSidebarFocus(1);
    activateSidebarFocus();
    moveSidebarFocus(1); moveSidebarFocus(1); moveSidebarFocus(1); // size slider
    activateSidebarFocus();
    assert.equal(size.classList.contains('launchpad-editing'), true);
    moveSidebarFocus(-1); // Up raises
    assert.equal(size.value, '105', '(140 - 50) / 20 = 4.5, rounded to whole steps');
    moveSidebarFocus(1); moveSidebarFocus(1);
    assert.equal(size.value, '95');
    for (let i = 0; i < 20; i++) moveSidebarFocus(1);
    assert.equal(size.value, '50', 'clamped to the minimum');
    assert.deepEqual(changes.slice(0, 2), ['size-slider input 105', 'size-slider change 105'], 'as if dragged and released');

    assert.equal(backSidebar(), 'stop-editing');
    assert.equal(size.classList.contains('launchpad-editing'), false);
    assert.equal(moveSidebarFocus(1).id, 'alpha-slider', 'Down moves the highlight again');
    activateSidebarFocus();
    moveSidebarFocus(-1);
    assert.equal(alpha.value, '0.65', 'decimal steps stay clean');
});

test('Left closes the section holding the highlight, then the menu', () => {
    reset();
    setSidebarOpen(true);
    moveSidebarFocus(1); moveSidebarFocus(1); moveSidebarFocus(1);
    activateSidebarFocus();
    moveSidebarFocus(1); moveSidebarFocus(1);
    assert.equal(backSidebar(), 'close-section');
    assert.equal(customization.dropdown.classList.contains('open'), false);
    assert.equal(customization.toggle.classList.contains('launchpad-focus'), true, 'the highlight goes back to the section title');
    assert.equal(backSidebar(), 'close-menu');
    assert.equal(isSidebarOpen(), false);
    assert.equal(customization.toggle.classList.contains('launchpad-focus'), false, 'no highlight left behind');
});

test('a section closed with the mouse sends the highlight back to its title', () => {
    reset();
    setSidebarOpen(true);
    moveSidebarFocus(1); moveSidebarFocus(1); moveSidebarFocus(1);
    activateSidebarFocus();
    moveSidebarFocus(1); moveSidebarFocus(1); // stickers
    customization.toggle.click(); // the mouse closes the section
    assert.equal(moveSidebarFocus(-1).id, 'open-project-browser', 'continues from the section title');
    assert.equal(focusedId(), 'open-project-browser');
});
