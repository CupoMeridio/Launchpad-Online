/**
 * Tests for the project browser modal (js/projectBrowser.js): card rendering,
 * search, combined difficulty/origin/device filters, expansion with YouTube
 * video, and project selection. The real module runs against the shared
 * browser stubs, so the DOM interactions go through the same code paths as in
 * the application.
 */
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import JSZip from 'jszip';
import { installBrowserStubs } from './helpers/browserStubs.js';

const { elements, windowEvents } = installBrowserStubs();

const {
    initializeProjectBrowser,
    getProjectCardElement,
    openProjectBrowser,
    closeProjectBrowser,
    addProject,
    removeProject,
    isProjectBrowserOpen,
    moveProjectBrowserSelection,
    openProjectBrowserSelection
} = await import('../js/projectBrowser.js');
const { markProjectButtonSelected } = await import('../js/project.js');

const PROJECTS = [
    {
        id: 'faded',
        name: 'Alan Walker - Faded',
        artist: 'Alan Walker',
        title: 'Faded',
        creator: 'Launchpad PWA',
        difficulty: 'hard',
        origin: 'ableton',
        targetDevice: 'rgb',
        description: 'Melodic anthem',
        video: '',
        configPath: 'projects/faded.json'
    },
    {
        id: 'weapon',
        name: 'M4SONIC - Weapon',
        artist: 'M4SONIC',
        title: 'Weapon',
        creator: 'Launchpad PWA',
        difficulty: 'easy',
        origin: 'ableton',
        targetDevice: 'legacy',
        description: 'Vocal chops',
        video: 'https://youtu.be/dQw4w9WgXcQ',
        configPath: 'projects/weapon.json'
    },
    {
        id: 'original',
        name: 'Original Idea',
        title: 'Original Idea',
        difficulty: 'medium',
        origin: 'original',
        targetDevice: 'rgb',
        description: 'Built in the app',
        video: '',
        configPath: 'projects/original.json'
    },
    {
        id: 'unknown-device',
        name: 'KDrew - Circles',
        artist: 'KDrew',
        title: 'Circles',
        difficulty: 'hard',
        origin: 'ableton',
        // Unrecognized values must not show a tag.
        targetDevice: 'bogus',
        description: 'Ritmic',
        video: '',
        configPath: 'projects/circles.json'
    }
];

let selected = [];

const results = () => elements.get('project-browser-results');
const filters = () => elements.get('project-browser-filters');
const search = () => elements.get('project-browser-search');
const empty = () => elements.get('project-browser-empty');
const dialog = () => elements.get('project-browser');

const cards = () => results().children;
const cardFor = id => cards().find(card => card.dataset.projectId === id);
const summaryOf = card => card.children[0];
const detailOf = card => card.children[1];
const videoOf = card => detailOf(card).children[0];
const infoOf = card => detailOf(card).children[1];
const descriptionOf = card => infoOf(card).children.find(child => child.classList.contains('project-card-description'));
const badgesOf = card => summaryOf(card).children[2].children;
const badgeOf = (card, kind) => badgesOf(card).find(badge => badge.dataset[kind] !== undefined);
const chips = () => filters().children.flatMap(group => group.children[1].children);
const chipFor = value => chips().find(chip => chip.dataset.value === value);
const visibleIds = () => cards().filter(card => !card.hidden).map(card => card.dataset.projectId);
const sortSelect = () => elements.get('project-browser-sort');
const cardOrder = () => cards().map(card => card.dataset.projectId);
/** Cards picked with the Launchpad arrows. */
const launchpadFocus = () => cards().filter(card => card.classList.contains('launchpad-focus')).map(card => card.dataset.projectId);

function setSort(value) {
    sortSelect().value = value;
    sortSelect().dispatch('change');
}

function resetFilters() {
    chips().filter(chip => chip.dataset.value === '').forEach(chip => chip.dispatch('click'));
    search().value = '';
    search().dispatch('input');
}

beforeEach(() => {
    selected = [];
    initializeProjectBrowser(PROJECTS, { onSelect: (project, card) => selected.push({ project, card }) });
    resetFilters();
});

const importButton = () => elements.get('project-browser-import');
const zipInput = () => elements.get('project-browser-zip-input');
const storageBar = () => elements.get('project-browser-storage');
const clearButton = () => elements.get('project-browser-clear-imports');
const removeDialog = () => elements.get('confirm-dialog');
const notificationTexts = () => elements.get('notification-container').children.map(node => node.textContent);

/**
 * A minimal valid project manifest plus one packaged sample, zipped in memory.
 * @returns {Promise<ArrayBuffer>}
 */
async function zipBytes() {
    const zip = new JSZip();
    const sounds = Array.from({ length: 64 }, (_, index) => (index === 0 ? ['samples/page-1/pad-1.wav'] : []));
    zip.file('project.json', JSON.stringify({
        id: 'custom-zip',
        name: 'Custom - Zip',
        pages: [{ name: 'Page 1', sounds }]
    }));
    zip.file('samples/page-1/pad-1.wav', Buffer.from('RIFF'));

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/** Shows notifications without leaving their fade timers pending. */
function silenceTimers() {
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = () => 0;
    return () => { globalThis.setTimeout = realSetTimeout; };
}

async function waitFor(predicate, label) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        if (predicate()) return;
        await new Promise(resolve => setImmediate(resolve));
    }
    throw new Error(`Timed out waiting for ${label}`);
}

test('renders a collapsed card per project with difficulty, origin and device badges', () => {
    assert.equal(cards().length, 4);

    for (const card of cards()) {
        assert.equal(detailOf(card).hidden, true, 'details start collapsed');
        assert.equal(summaryOf(card).getAttribute('aria-expanded'), 'false');
    }

    assert.equal(badgeOf(cardFor('faded'), 'difficulty').dataset.difficulty, 'hard');
    assert.equal(badgeOf(cardFor('faded'), 'difficulty').getAttribute('data-i18n'), 'projectBrowser.difficulty.hard');
    assert.equal(badgeOf(cardFor('weapon'), 'origin').dataset.origin, 'ableton');
    assert.equal(badgeOf(cardFor('weapon'), 'device').dataset.device, 'legacy');
    assert.equal(badgeOf(cardFor('original'), 'origin').dataset.origin, 'original');
    assert.equal(badgeOf(cardFor('original'), 'device').dataset.device, 'rgb');
});

test('says which projects change the page by themselves', () => {
    const tagged = project => badgesOf(addProject(project)).some(badge => badge.classList.contains('project-card-page-change'));
    const [base] = PROJECTS;
    assert.equal(tagged({ ...base, id: 'auto', autoPageChange: true }), true);
    assert.equal(tagged({ ...base, id: 'manual', autoPageChange: false }), false);
    const pages = [{ pageChanges: [[null, 1]] }, {}];
    assert.equal(tagged({ ...base, id: 'imported-auto', imported: true, pages }), true);
});

test('explains the device tag, and shows none for an unrecognized device', () => {
    assert.equal(badgeOf(cardFor('weapon'), 'device').getAttribute('data-i18n-title'), 'projectBrowser.device.legacyHint');
    assert.equal(badgeOf(cardFor('original'), 'device').getAttribute('data-i18n-title'), 'projectBrowser.device.rgbHint');
    assert.ok(!badgeOf(cardFor('unknown-device'), 'device'));
});

test('built-in descriptions carry a translation key; imported ones keep their own text', () => {
    const builtIn = descriptionOf(cardFor('faded'));
    assert.equal(builtIn.getAttribute('data-i18n'), 'projectBrowser.projectDescription.faded');
    assert.equal(builtIn.textContent, 'Melodic anthem');

    addProject({ ...PROJECTS[0], id: 'my-faded', imported: true, description: 'My own description' });
    const imported = descriptionOf(cardFor('my-faded'));
    assert.equal(imported.getAttribute('data-i18n'), null, 'imported descriptions are never translated');
    assert.equal(imported.textContent, 'My own description');
});

test('search matches title, artist and description', () => {
    search().value = 'weapon';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), ['weapon']);

    search().value = 'kdrew';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), ['unknown-device']);

    search().value = 'anthem';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), ['faded']);

    search().value = 'nothing-here';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), []);
    assert.equal(empty().hidden, false, 'empty state is shown');

    search().value = '';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), ['unknown-device', 'faded', 'original', 'weapon']);
    assert.equal(empty().hidden, true);
});

test('difficulty, origin and device filters combine', () => {
    chipFor('hard').dispatch('click');
    assert.deepEqual(visibleIds(), ['unknown-device', 'faded']);

    chipFor('original').dispatch('click');
    assert.deepEqual(visibleIds(), [], 'no hard original project');
    assert.equal(empty().hidden, false);

    chipFor('medium').dispatch('click');
    assert.deepEqual(visibleIds(), ['original']);

    chipFor('legacy').dispatch('click');
    assert.deepEqual(visibleIds(), [], 'original project targets RGB');

    chips().filter(chip => chip.dataset.value === '').forEach(chip => chip.dispatch('click'));
    assert.deepEqual(visibleIds(), ['unknown-device', 'faded', 'original', 'weapon']);
});

test('the cards are sorted by title by default, and for an unknown preset', () => {
    assert.equal(sortSelect().value, 'title');
    // Titles: Circles, Faded, Original Idea, Weapon.
    assert.deepEqual(cardOrder(), ['unknown-device', 'faded', 'original', 'weapon']);

    setSort('difficulty');
    setSort('bogus');
    assert.deepEqual(cardOrder(), ['unknown-device', 'faded', 'original', 'weapon'], 'unknown presets fall back');
});

test('artist and difficulty presets use the title as the tie-breaker', () => {
    setSort('artist');
    // Artists: Alan Walker, M4SONIC, none, KDrew.
    assert.deepEqual(cardOrder(), ['original', 'faded', 'unknown-device', 'weapon']);

    setSort('difficulty');
    // Easy, medium, then the two hard ones by title (Circles, Faded).
    assert.deepEqual(cardOrder(), ['weapon', 'original', 'unknown-device', 'faded']);
});

test('the creator preset orders by author, then title', () => {
    addProject({ ...PROJECTS[1], id: 'zed-cover', name: 'Zed - Cover', artist: 'Zed', title: 'Cover', creator: 'Zed', video: '' });
    setSort('creator');
    // Creators: none (Circles, Original Idea), Launchpad PWA (Faded, Weapon), Zed.
    assert.deepEqual(cardOrder(), ['unknown-device', 'original', 'faded', 'weapon', 'zed-cover']);
});

test('sorting and filtering combine', () => {
    setSort('difficulty');
    chipFor('hard').dispatch('click');
    assert.deepEqual(visibleIds(), ['unknown-device', 'faded']);
    assert.deepEqual(cardOrder(), ['weapon', 'original', 'unknown-device', 'faded'], 'hidden cards keep their sorted position');

    chipFor('easy').dispatch('click');
    setSort('title');
    assert.deepEqual(visibleIds(), ['weapon']);
});

test('re-applying the current sort does not move the cards in the DOM', () => {
    const container = results();
    const append = container.appendChild;
    let moves = 0;
    container.appendChild = child => {
        moves += 1;
        return append(child);
    };

    try {
        setSort('artist');
        assert.ok(moves > 0, 'sorting moves the cards');

        moves = 0;
        setSort('artist');
        assert.equal(moves, 0, 'an unchanged order must not reload an open video');
    } finally {
        container.appendChild = append;
    }
});

test('expanding a card embeds the tutorial and collapses the previous one', () => {
    const weapon = cardFor('weapon');
    summaryOf(weapon).dispatch('click');

    assert.equal(weapon.classList.contains('expanded'), true);
    assert.equal(detailOf(weapon).hidden, false);
    assert.equal(summaryOf(weapon).getAttribute('aria-expanded'), 'true');
    const frame = videoOf(weapon).children[0];
    assert.equal(frame.tagName, 'IFRAME');
    assert.equal(frame.src, 'https://www.youtube.com/embed/dQw4w9WgXcQ');

    const faded = cardFor('faded');
    summaryOf(faded).dispatch('click');

    assert.equal(faded.classList.contains('expanded'), true);
    assert.equal(weapon.classList.contains('expanded'), false, 'only one card stays open');
    assert.equal(detailOf(weapon).hidden, true);
    assert.equal(videoOf(weapon).children.length, 0, 'the previous iframe is removed');

    const placeholder = videoOf(faded).children[0];
    assert.equal(placeholder.children[0].textContent, 'Video tutorial not available');
    assert.match(placeholder.children[1].href, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
});

test('selecting a project closes the dialog and reports the project and card', () => {
    openProjectBrowser();
    assert.equal(dialog().getAttribute('open'), '');

    const card = cardFor('faded');
    summaryOf(card).dispatch('click');
    const selectButton = infoOf(card).children.at(-1);
    selectButton.dispatch('click');

    assert.equal(selected.length, 1);
    assert.equal(selected[0].project.id, 'faded');
    assert.equal(selected[0].card, card);
    assert.equal(dialog().getAttribute('open'), null, 'the dialog is closed');
    assert.equal(card.classList.contains('expanded'), false, 'cards are collapsed again');
});

test('an imported card starts unhighlighted and can take the selected state', () => {
    const card = addProject(
        { ...PROJECTS[2], id: 'original-imported', imported: true, storageId: 'original' },
        { reveal: true }
    );

    assert.equal(card, cardFor('original-imported'), 'addProject returns the new card');
    assert.equal(card.classList.contains('selected'), false);

    markProjectButtonSelected(card);
    assert.equal(card.classList.contains('selected'), true);

    const builtIn = cardFor('faded');
    markProjectButtonSelected(builtIn);
    assert.equal(builtIn.classList.contains('selected'), true);
    assert.equal(card.classList.contains('selected'), false, 'the previous selection is cleared');
});

test('getProjectCardElement resolves cards by project id', () => {
    assert.equal(getProjectCardElement('weapon'), cardFor('weapon'));
    assert.equal(getProjectCardElement('missing'), null);
});

test('closeProjectBrowser clears an open dialog', () => {
    openProjectBrowser();
    closeProjectBrowser();
    assert.equal(dialog().getAttribute('open'), null);
});

test('an imported project keeps its id unique and can be removed from the device', async () => {
    const removed = [];
    initializeProjectBrowser(PROJECTS, {
        onRemoveImported: (project) => {
            removed.push(project);
            return Promise.resolve(true);
        }
    });

    const imported = { ...PROJECTS[0], id: 'faded-imported', imported: true, storageId: 'faded' };
    addProject(imported);

    const card = cardFor('faded-imported');
    assert.ok(card, 'the imported project gets its own card');
    const badge = badgesOf(card).find(node => node.classList.contains('project-card-imported'));
    assert.ok(badge, 'the card is marked as imported');
    assert.equal(badge.getAttribute('data-i18n'), 'projectBrowser.imported');

    summaryOf(card).dispatch('click');
    const removeButton = infoOf(card).children.at(-1);
    assert.equal(removeButton.classList.contains('project-remove-btn'), true);
    removeButton.dispatch('click');

    assert.equal(removeDialog().getAttribute('open'), '', 'the confirmation dialog opens');
    assert.equal(removed.length, 0, 'nothing is deleted before confirming');

    elements.get('confirm-dialog-confirm').dispatch('click');
    await waitFor(() => removed.length === 1, 'the removal callback');

    assert.equal(removed[0].storageId, 'faded');
    assert.equal(removeDialog().getAttribute('open'), null, 'the dialog closes');
});

test('an imported project with no other tag still shows "Imported" in its detail', () => {
    initializeProjectBrowser(PROJECTS);
    addProject({ id: 'bare-imported', name: 'Bare', title: 'Bare', imported: true, storageId: 'bare', configPath: '' });
    const card = cardFor('bare-imported');
    const tags = infoOf(card).children.find(node => node.classList.contains('project-card-detail-tags'));
    assert.ok(tags, 'the detail has its tag list');
    assert.deepEqual(tags.children.map(node => node.getAttribute('data-i18n')), ['projectBrowser.imported']);
});

test('cancelling the removal dialog keeps the project', () => {
    let removals = 0;
    initializeProjectBrowser(PROJECTS, {
        onRemoveImported: () => {
            removals += 1;
            return Promise.resolve(true);
        }
    });
    addProject({ ...PROJECTS[0], id: 'faded-imported', imported: true, storageId: 'faded' });

    const card = cardFor('faded-imported');
    summaryOf(card).dispatch('click');
    infoOf(card).children.at(-1).dispatch('click');
    elements.get('confirm-dialog-cancel').dispatch('click');

    assert.equal(removeDialog().getAttribute('open'), null);
    assert.equal(removals, 0);
    assert.ok(cardFor('faded-imported'), 'the card stays');
});

test('the storage bar shows imported projects and clears them all after confirmation', async () => {
    let clears = 0;
    initializeProjectBrowser(PROJECTS, {
        onClearImported: () => {
            clears += 1;
            return Promise.resolve(true);
        }
    });
    const record = { files: [{ blob: { size: 2 * 1024 * 1024 } }] };
    addProject({ ...PROJECTS[0], id: 'one-imported', imported: true, storageId: 'one', record });
    addProject({ ...PROJECTS[1], id: 'two-imported', imported: true, storageId: 'two', record });

    assert.equal(storageBar().hidden, false);
    assert.equal(clearButton().disabled, false);

    clearButton().dispatch('click');
    assert.equal(removeDialog().getAttribute('open'), '', 'the confirmation dialog opens');
    assert.equal(clears, 0);

    elements.get('confirm-dialog-confirm').dispatch('click');
    await waitFor(() => clears === 1 && cards().length === 4, 'the imported cards to be removed');

    assert.equal(storageBar().hidden, true);
    assert.equal(cardFor('one-imported'), undefined);
    assert.equal(cardFor('two-imported'), undefined);
});

test('the storage bar also shows the browser estimate for the whole site', async () => {
    const hadStorage = Object.prototype.hasOwnProperty.call(globalThis.navigator, 'storage');
    const previousStorage = globalThis.navigator.storage;
    let estimates = 0;
    Object.defineProperty(globalThis.navigator, 'storage', {
        configurable: true,
        value: {
            estimate: async () => {
                estimates += 1;
                return { usage: 12 * 1024 * 1024, quota: 120 * 1024 * 1024 };
            }
        }
    });

    try {
        initializeProjectBrowser(PROJECTS);
        addProject({
            ...PROJECTS[0],
            id: 'estimated-imported',
            imported: true,
            storageId: 'estimated',
            record: { files: [{ blob: { size: 1024 } }] }
        });

        const total = elements.get('project-browser-storage-total');
        await waitFor(() => total.hidden === false, 'the storage estimate');
        assert.equal(estimates, 1);
    } finally {
        if (hadStorage) {
            Object.defineProperty(globalThis.navigator, 'storage', {
                configurable: true,
                value: previousStorage
            });
        } else {
            delete globalThis.navigator.storage;
        }
    }
});

test('a runtime import clears active filters so its card is visible', () => {
    initializeProjectBrowser(PROJECTS);
    search().value = 'faded';
    search().dispatch('input');
    assert.deepEqual(visibleIds(), ['faded']);

    addProject(
        { ...PROJECTS[1], id: 'weapon-imported', imported: true, storageId: 'weapon' },
        { reveal: true }
    );

    assert.ok(visibleIds().includes('weapon-imported'), 'the imported card is visible');
    assert.equal(search().value, '', 'the search was reset');
});

test('re-importing a stored project replaces its card instead of duplicating it', () => {
    initializeProjectBrowser(PROJECTS);
    const first = { ...PROJECTS[0], id: 'weapon-imported', imported: true, storageId: 'weapon' };
    addProject(first);
    const count = cards().length;

    addProject({ ...first, name: 'M4SONIC - Weapon (new edit)' });

    assert.equal(cards().length, count, 'no duplicate card');
    assert.equal(cards().filter(card => card.dataset.projectId === 'weapon-imported').length, 1);
});

test('removeProject takes a project out of the list', () => {
    initializeProjectBrowser(PROJECTS);
    addProject({ ...PROJECTS[2], id: 'original-imported', imported: true, storageId: 'original' });

    removeProject('original-imported');

    assert.equal(cardFor('original-imported'), undefined);
    assert.equal(getProjectCardElement('original-imported'), null);
});

test('a valid .zip loads the project, then closes the picker', async () => {
    const imported = [];
    initializeProjectBrowser(PROJECTS, {
        onImportProject: (project, objectUrls) => {
            imported.push({ project, objectUrls });
            return Promise.resolve(true);
        }
    });
    openProjectBrowser();

    URL.createObjectURL = file => `blob:zip-${file.name}`;
    URL.revokeObjectURL = () => {};
    zipInput().files = [await zipBytes()];

    const restoreTimers = silenceTimers();
    try {
        zipInput().dispatch('change');
        await waitFor(() => imported.length === 1, 'the project to reach the player');
    } finally {
        restoreTimers();
    }

    assert.equal(imported[0].project.id, 'custom-zip');
    assert.equal(imported[0].project.name, 'Custom - Zip');
    assert.equal(imported[0].project.imported, true);
    assert.equal(imported[0].project.storageId, 'custom-zip', 'the active project can be traced back to its stored record');
    assert.match(imported[0].project.pages[0].sounds[0][0], /^blob:zip-/, 'packaged samples become object URLs');
    assert.deepEqual(imported[0].objectUrls, ['blob:zip-pad-1.wav']);
    assert.equal(dialog().getAttribute('open'), null, 'the picker closes once the archive is valid');
});

test('a malformed .zip keeps the picker open and re-enables the import button', async () => {
    const imported = [];
    initializeProjectBrowser(PROJECTS, {
        onImportProject: (project) => {
            imported.push(project);
            return Promise.resolve(true);
        }
    });
    openProjectBrowser();
    zipInput().files = [new Uint8Array([1, 2, 3, 4]).buffer];

    const restoreTimers = silenceTimers();
    try {
        zipInput().dispatch('change');
        await waitFor(
            () => notificationTexts().includes('projectBrowser.importError'),
            'the import error notification'
        );
    } finally {
        restoreTimers();
    }

    assert.equal(imported.length, 0, 'the player never receives an invalid archive');
    assert.equal(dialog().getAttribute('open'), '', 'the picker stays open');
    assert.equal(importButton().disabled, false, 'the import button is usable again');
});

test('importing is refused with a message while a project is loading', () => {
    let busy = true;
    let fileDialogs = 0;
    zipInput().click = () => { fileDialogs += 1; };
    initializeProjectBrowser(PROJECTS, {
        onImportProject: () => assert.fail('must not import'),
        isProjectLoading: () => busy
    });

    const restoreTimers = silenceTimers();
    try {
        importButton().dispatch('click');
        assert.equal(fileDialogs, 0, 'the file picker does not open');
        assert.equal(notificationTexts().at(-1), 'projectBrowser.importBusy');

        busy = false;
        importButton().dispatch('click');
        assert.equal(fileDialogs, 1, 'the picker opens once the player is idle');
    } finally {
        restoreTimers();
    }
});

test('the Launchpad arrows walk the visible cards in screen order and load the picked one', () => {
    closeProjectBrowser(); // earlier tests may leave it open
    assert.equal(moveProjectBrowserSelection(1), false, 'closed: nothing to walk');
    openProjectBrowser();
    assert.equal(isProjectBrowserOpen(), true);
    const order = visibleIds();

    moveProjectBrowserSelection(1);
    assert.deepEqual(launchpadFocus(), [order[0]], 'the first press picks the first card');
    moveProjectBrowserSelection(1);
    assert.deepEqual(launchpadFocus(), [order[1]]);
    moveProjectBrowserSelection(-1);
    moveProjectBrowserSelection(-1);
    assert.deepEqual(launchpadFocus(), [order[0]], 'it stops at the first card');

    assert.equal(openProjectBrowserSelection(), true);
    assert.deepEqual(selected.map(entry => entry.project.id), [order[0]], 'loaded like its Select button');
    assert.equal(isProjectBrowserOpen(), false, 'the browser closes');
    assert.deepEqual(launchpadFocus(), [], 'closing clears the pick');
});

test('the first arrow press starts from the loaded project and never lands on a hidden card', () => {
    closeProjectBrowser(); // earlier tests may leave it open
    markProjectButtonSelected(cardFor('original'));
    openProjectBrowser();
    moveProjectBrowserSelection(1);
    assert.deepEqual(launchpadFocus(), ['original'], 'starts from the loaded project');
    closeProjectBrowser();

    chipFor('hard').dispatch('click');
    openProjectBrowser();
    for (let press = 0; press < 5; press++) {
        moveProjectBrowserSelection(1);
        assert.ok(visibleIds().includes(launchpadFocus()[0]), 'only visible cards are picked');
    }
    closeProjectBrowser();
});

test('nothing is loaded without a pick, and Escape clears the pick like the close button', () => {
    closeProjectBrowser(); // earlier tests may leave it open
    openProjectBrowser();
    assert.equal(openProjectBrowserSelection(), false);
    assert.equal(isProjectBrowserOpen(), true, 'the browser stays open');

    moveProjectBrowserSelection(1);
    windowEvents.length = 0;
    dialog().removeAttribute('open'); // Escape: the native dialog closes by itself...
    dialog().dispatch('close'); // ...and fires 'close'
    assert.deepEqual(launchpadFocus(), []);
    assert.deepEqual(windowEvents.filter(event => event.type === 'project-browser-change').map(event => event.detail),
        [{ open: false }], 'the top row is told the browser closed');
});

test('opening the browser is announced to the rest of the app', () => {
    closeProjectBrowser(); // earlier tests may leave it open
    windowEvents.length = 0;
    openProjectBrowser();
    assert.deepEqual(windowEvents.filter(event => event.type === 'project-browser-change').map(event => event.detail), [{ open: true }]);
    closeProjectBrowser();
});
