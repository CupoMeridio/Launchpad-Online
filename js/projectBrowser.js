/**
 * PROJECT BROWSER (projectBrowser.js)
 *
 * Searchable project picker shown as a modal dialog. Projects are classified
 * by difficulty (easy/medium/hard) and origin (Ableton conversion vs. original
 * app project); each dimension has its own filter row, and a sort menu offers
 * title, artist, creator and difficulty presets. Cards start collapsed;
 * expanding one reveals the reference YouTube tutorial and the project
 * description, plus the button that actually loads the project.
 *
 * Static labels are created with `data-i18n*` attributes (not `translate()` at
 * build time) because this module is initialised before the locale file has
 * loaded: the i18n layer fills them in afterwards and refreshes them on a
 * language change.
 *
 * Entries flagged `imported` come from the browser's IndexedDB store (see
 * app.js); this module only renders them and reports removal, while the
 * composition root owns persistence.
 */

import { getTranslation, refreshTranslations, translate } from './i18n.js';
import { normalizeTargetDevice, PROJECT_DIFFICULTIES, PROJECT_ORIGINS } from './constants.js';
import { closeDialog, confirmDialog, isDialogOpen, openDialog } from './dialog.js';
import { splitProjectName } from './projectCreatorModel.js';
import { showNotification } from './notifications.js';
import { revokeObjectUrls } from './projectZip.js';
import {
    buildImportedProject,
    createUniqueProjectId,
    readImportedProjectArchive
} from './importedProjects.js';

const state = {
    projects: [],
    cards: new Map(),
    activeDifficulty: '',
    activeOrigin: '',
    activeDevice: '',
    sort: 'catalog',
    query: '',
    onSelect: null,
    onImportProject: null,
    onRemoveImported: null,
    onClearImported: null,
    isProjectLoading: null
};

// Invalidates an in-flight storage estimate when the project list changes.
let storageEstimateSequence = 0;

/** Project picked with the Launchpad arrows while the browser is open (null: none). */
let launchpadFocusId = null;

const DIFFICULTY_OPTIONS = [
    { value: '', i18n: 'projectBrowser.filterAll', fallback: 'All' },
    { value: 'easy', i18n: 'projectBrowser.difficulty.easy', fallback: 'Easy' },
    { value: 'medium', i18n: 'projectBrowser.difficulty.medium', fallback: 'Medium' },
    { value: 'hard', i18n: 'projectBrowser.difficulty.hard', fallback: 'Hard' }
];

const ORIGIN_OPTIONS = [
    { value: '', i18n: 'projectBrowser.filterAll', fallback: 'All' },
    { value: 'ableton', i18n: 'projectBrowser.origin.ableton', fallback: 'Ableton' },
    { value: 'original', i18n: 'projectBrowser.origin.original', fallback: 'Original' }
];

const DEVICE_OPTIONS = [
    { value: '', i18n: 'projectBrowser.filterAll', fallback: 'All' },
    { value: 'universal', i18n: 'projectBrowser.device.universal', fallback: 'Universal' },
    { value: 'legacy', i18n: 'projectBrowser.device.legacy', fallback: 'Classic / MK2' },
    { value: 'rgb', i18n: 'projectBrowser.device.rgb', fallback: 'MK3 / Pro' }
];

// `catalog` keeps the order the projects are listed in, which mixes built-in
// and imported projects; the other presets are multi-criteria sorts.
const SORT_OPTIONS = [
    { value: 'catalog', i18n: 'projectBrowser.sort.catalog', fallback: 'Catalog order' },
    { value: 'title', i18n: 'projectBrowser.sort.title', fallback: 'Title A–Z' },
    { value: 'artist', i18n: 'projectBrowser.sort.artist', fallback: 'Artist, then title' },
    { value: 'creator', i18n: 'projectBrowser.sort.creator', fallback: 'Creator, then title' },
    { value: 'difficulty', i18n: 'projectBrowser.sort.difficulty', fallback: 'Difficulty, then title' }
];

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function projectArtist(project) {
    return project.artist || splitProjectName(project.name).artist;
}

function projectTitle(project) {
    return project.title || splitProjectName(project.name).title;
}

function projectDifficulty(project) {
    return PROJECT_DIFFICULTIES.includes(project.difficulty) ? project.difficulty : '';
}

function projectCreator(project) {
    return project.creator || '';
}

/**
 * Translation key for a built-in project's description. Imported projects keep
 * the description from their own archive, so they deliberately have no key.
 * @param {object} project
 * @returns {string|null}
 */
function projectDescriptionKey(project) {
    return project.imported ? null : `projectBrowser.projectDescription.${project.id}`;
}

/**
 * Description in the current UI language, falling back to the English one stored
 * in the project file when the locale does not translate it.
 * @param {object} project
 * @returns {string}
 */
function projectDescription(project) {
    const key = projectDescriptionKey(project);
    const text = key ? getTranslation(key) : '';
    return text && text !== key ? text : (project.description || '');
}

function projectOrigin(project) {
    return PROJECT_ORIGINS.includes(project.origin) ? project.origin : '';
}

function projectTargetDevice(project) {
    return project.targetDevice ? normalizeTargetDevice(project.targetDevice) : '';
}

function compareText(collator, field, a, b) {
    return collator.compare(field(a), field(b));
}

/**
 * Shared tie-breaker: title first, then artist, so projects that share the
 * leading criterion still get a predictable order.
 * @param {Intl.Collator} collator
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
function compareTitleThenArtist(collator, a, b) {
    return compareText(collator, projectTitle, a, b)
        || compareText(collator, projectArtist, a, b);
}

// PROJECT_DIFFICULTIES is declared from easiest to hardest, so its index is the
// sort rank; values outside the schema sort after all known ones.
function difficultyRank(project) {
    const index = PROJECT_DIFFICULTIES.indexOf(projectDifficulty(project));
    return index === -1 ? PROJECT_DIFFICULTIES.length : index;
}

/**
 * Orders a copy of the project list according to the selected preset, using the
 * UI language for the text comparisons (numbers compare naturally, so "MK2"
 * comes before "MK3"). Unknown difficulties sort last; an unrecognized preset
 * leaves the catalog order untouched.
 * @param {object[]} projects
 * @returns {object[]}
 */
function sortProjects(projects) {
    if (state.sort === 'catalog') return projects;

    const collator = new Intl.Collator(globalThis.document?.documentElement?.lang || undefined, {
        sensitivity: 'base',
        numeric: true
    });

    return [...projects].sort((a, b) => {
        if (state.sort === 'title') return compareTitleThenArtist(collator, a, b);
        if (state.sort === 'artist') {
            return compareText(collator, projectArtist, a, b)
                || compareText(collator, projectTitle, a, b);
        }
        if (state.sort === 'creator') {
            return compareText(collator, projectCreator, a, b) || compareTitleThenArtist(collator, a, b);
        }
        if (state.sort === 'difficulty') {
            return difficultyRank(a) - difficultyRank(b) || compareTitleThenArtist(collator, a, b);
        }
        return 0;
    });
}

function projectInitials(project) {
    const words = projectTitle(project).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const letters = words.slice(0, 2).map(word => word[0]).join('');
    return (letters || '?').toUpperCase();
}

/**
 * Normalises a YouTube URL (watch, youtu.be, embed, shorts) or bare video id
 * into an embeddable URL, or returns null when it cannot be recognised.
 * @param {string} video
 * @returns {string|null}
 */
function youtubeEmbedUrl(video) {
    if (typeof video !== 'string' || !video.trim()) return null;
    const value = video.trim();
    const match = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/.exec(value);
    if (match) return `https://www.youtube.com/embed/${match[1]}`;
    if (/^[\w-]{11}$/.test(value)) return `https://www.youtube.com/embed/${value}`;
    return null;
}

function youtubeSearchUrl(project) {
    const query = `${projectArtist(project)} ${projectTitle(project)} launchpad`.trim();
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function createImportedBadge() {
    const badge = createElement('span', 'project-card-tag project-card-imported', 'Imported');
    badge.setAttribute('data-i18n', 'projectBrowser.imported');
    return badge;
}

function createBadge(kind, value) {
    const badge = createElement('span', 'project-card-tag', '');
    if (kind === 'difficulty') {
        badge.classList.add('project-card-difficulty');
    } else if (kind === 'origin') {
        badge.classList.add('project-card-origin');
    } else {
        badge.classList.add('project-card-device');
    }
    badge.dataset[kind] = value;
    badge.setAttribute('data-i18n', `projectBrowser.${kind}.${value}`);
    return badge;
}

function appendBadges(container, project) {
    const badges = [
        ['difficulty', projectDifficulty(project)],
        ['origin', projectOrigin(project)],
        ['device', projectTargetDevice(project)]
    ].filter(([, value]) => !!value);

    badges.forEach(([kind, value]) => container.appendChild(createBadge(kind, value)));
    return badges.length > 0;
}

function renderVideo(entry) {
    const { project, video } = entry;
    video.replaceChildren();

    const embedUrl = youtubeEmbedUrl(project.video);
    if (embedUrl) {
        const frame = createElement('iframe', 'project-card-video-frame');
        frame.src = embedUrl;
        frame.loading = 'lazy';
        frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
        frame.allowFullscreen = true;
        frame.setAttribute('data-i18n-title', 'projectBrowser.videoTitle');
        frame.title = 'YouTube video';
        video.appendChild(frame);
        refreshTranslations();
        return;
    }

    const placeholder = createElement('div', 'project-video-placeholder');
    const message = createElement('span', 'project-video-message', 'Video tutorial not available');
    message.setAttribute('data-i18n', 'projectBrowser.noVideo');
    const search = createElement('a', 'project-video-search', 'Search on YouTube');
    search.setAttribute('data-i18n', 'projectBrowser.watchOnYouTube');
    search.href = youtubeSearchUrl(project);
    search.target = '_blank';
    search.rel = 'noopener noreferrer';
    placeholder.append(message, search);
    video.appendChild(placeholder);
    refreshTranslations();
}

function buildCard(project) {
    const title = projectTitle(project);
    const artist = projectArtist(project);

    const card = createElement('article', 'project-card');
    card.dataset.projectId = project.id;

    const summary = createElement('button', 'project-card-summary');
    summary.type = 'button';
    summary.setAttribute('aria-expanded', 'false');

    const thumb = createElement('span', 'project-card-thumb');
    const cover = typeof project.coverImage === 'string' ? project.coverImage.trim() : '';
    if (cover) {
        const image = document.createElement('img');
        image.className = 'project-card-thumb-image';
        image.src = cover;
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        thumb.appendChild(image);
    } else {
        thumb.textContent = projectInitials(project);
    }
    thumb.setAttribute('aria-hidden', 'true');

    const heading = createElement('span', 'project-card-heading');
    heading.appendChild(createElement('span', 'project-card-title', title));
    if (artist) heading.appendChild(createElement('span', 'project-card-artist', artist));
    if (project.creator) heading.appendChild(createElement('span', 'project-card-creator', project.creator));

    const badgeList = createElement('span', 'project-card-tag-list');
    appendBadges(badgeList, project);
    if (project.imported) badgeList.appendChild(createImportedBadge());

    const chevron = createElement('span', 'project-card-chevron');
    chevron.setAttribute('aria-hidden', 'true');

    summary.append(thumb, heading, badgeList, chevron);

    const detail = createElement('div', 'project-card-detail');
    detail.hidden = true;

    const video = createElement('div', 'project-card-video');

    const info = createElement('div', 'project-card-info');
    info.appendChild(createElement('h3', 'project-card-detail-title', title));
    if (artist) info.appendChild(createElement('p', 'project-card-detail-artist', artist));
    if (project.creator) info.appendChild(createElement('p', 'project-card-detail-creator', project.creator));

    const detailBadges = createElement('div', 'project-card-detail-tags');
    let hasDetailBadges = appendBadges(detailBadges, project);
    if (project.imported) {
        detailBadges.appendChild(createImportedBadge());
        hasDetailBadges = true;
    }
    if (hasDetailBadges) info.appendChild(detailBadges);

    const description = projectDescription(project);
    if (description) {
        const paragraph = createElement('p', 'project-card-description', description);
        const descriptionKey = projectDescriptionKey(project);
        // The key lets applyTranslations() swap the text on a language change;
        // an imported project has none, so its own description is never touched.
        if (descriptionKey) paragraph.setAttribute('data-i18n', descriptionKey);
        info.appendChild(paragraph);
    }

    const selectButton = createElement('button', 'project-select-btn', 'Select project');
    selectButton.type = 'button';
    selectButton.setAttribute('data-i18n', 'projectBrowser.select');
    selectButton.addEventListener('click', () => selectProject(project, card));
    info.appendChild(selectButton);

    if (project.imported) {
        info.appendChild(buildRemoveButton(project));
    }

    detail.append(video, info);
    card.append(summary, detail);

    const entry = { project, card, summary, detail, video };
    summary.addEventListener('click', () => {
        const willExpand = !card.classList.contains('expanded');
        collapseAll();
        if (willExpand) setExpanded(entry, true);
    });

    state.cards.set(project.id, entry);
    return card;
}

function buildRemoveButton(project) {
    const button = createElement('button', 'project-remove-btn', 'Remove from device');
    button.type = 'button';
    button.setAttribute('data-i18n', 'projectBrowser.removeImported');
    button.addEventListener('click', () => requestRemoval(project, button));
    return button;
}

function setExpanded(entry, expanded) {
    entry.card.classList.toggle('expanded', expanded);
    entry.summary.setAttribute('aria-expanded', String(expanded));
    entry.detail.hidden = !expanded;
    if (expanded) {
        renderVideo(entry);
    } else {
        entry.video.replaceChildren();
    }
}

function collapseAll() {
    state.cards.forEach(entry => {
        if (entry.card.classList.contains('expanded')) setExpanded(entry, false);
    });
}

function buildFilterGroup({ labelKey, stateKey, options }) {
    const group = createElement('div', 'project-filter-group');
    const label = createElement('span', 'project-filter-label', '');
    label.setAttribute('data-i18n', labelKey);

    const row = createElement('div', 'project-browser-filter-row');
    options.forEach(option => {
        const button = createElement('button', 'project-browser-filter', option.fallback);
        button.type = 'button';
        button.dataset.value = option.value;
        button.setAttribute('data-i18n', option.i18n);
        if (state[stateKey] === option.value) button.classList.add('active');
        button.addEventListener('click', () => {
            state[stateKey] = option.value;
            row.querySelectorAll('.project-browser-filter').forEach(other => {
                other.classList.toggle('active', other.dataset.value === option.value);
            });
            applyFilters();
        });
        row.appendChild(button);
    });

    group.append(label, row);
    return group;
}

function formatBytes(bytes) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
    return `${formatted} ${units[unit]}`;
}

/**
 * Shows how much the imported projects take up, plus the browser's estimate for
 * the whole site, and offers to clear all the imports.
 */
function updateStorageBar() {
    const bar = document.getElementById('project-browser-storage');
    const label = document.getElementById('project-browser-storage-size');
    const total = document.getElementById('project-browser-storage-total');
    const button = document.getElementById('project-browser-clear-imports');
    if (!bar) return;

    const requestId = ++storageEstimateSequence;
    if (total) {
        total.hidden = true;
        total.textContent = '';
    }

    const imported = state.projects.filter(project => project.imported);
    bar.hidden = imported.length === 0;
    if (button) button.disabled = imported.length === 0;
    if (!label) return;

    const bytes = imported.reduce((sum, project) => sum + (project.record?.files || [])
        .reduce((fileSum, file) => fileSum + (file.blob?.size || 0), 0), 0);
    label.textContent = translate('projectBrowser.storageSummary', {
        count: imported.length,
        size: formatBytes(bytes)
    });

    if (!total || imported.length === 0) return;
    if (typeof globalThis.navigator?.storage?.estimate !== 'function') return;

    // Best effort: the import total above is available even if the estimate is
    // unsupported, refused or fails.
    Promise.resolve()
        .then(() => globalThis.navigator.storage.estimate())
        .then(estimate => {
            if (requestId !== storageEstimateSequence || bar.hidden) return;
            const used = Number(estimate?.usage);
            const quota = Number(estimate?.quota);
            if (!Number.isFinite(used) || !Number.isFinite(quota) || quota <= 0) return;
            total.textContent = translate('projectBrowser.storageTotal', {
                used: formatBytes(used),
                quota: formatBytes(quota)
            });
            total.hidden = false;
        })
        .catch(() => {});
}

/** Clears search and filters so a newly imported project is visible. */
function resetFilters() {
    state.activeDifficulty = '';
    state.activeOrigin = '';
    state.activeDevice = '';
    state.query = '';

    const search = document.getElementById('project-browser-search');
    if (search) search.value = '';
    document.querySelectorAll('#project-browser-filters .project-browser-filter').forEach(button => {
        button.classList.toggle('active', button.dataset.value === '');
    });
}

function removeAllImportedProjects() {
    state.projects
        .filter(project => project.imported)
        .map(project => project.id)
        .forEach(removeProject);
}

/**
 * Runs an action the user confirmed in the shared dialog, keeping its trigger
 * disabled meanwhile. The action reports failure by returning false; the
 * callback that performed it already showed the error notification.
 * @param {HTMLElement|null} trigger
 * @param {() => Promise<boolean>|boolean} action
 * @param {() => void} [afterSuccess]
 */
async function runConfirmed(trigger, action, afterSuccess = null) {
    if (trigger) trigger.disabled = true;
    let succeeded = false;
    try {
        succeeded = await action();
    } catch (_) {
        succeeded = false;
    } finally {
        if (trigger) trigger.disabled = false;
    }

    if (succeeded !== false && afterSuccess) afterSuccess();
}

async function requestRemoval(project, button) {
    if (!state.onRemoveImported) return;
    const confirmed = await confirmDialog({
        title: translate('projectBrowser.removeTitle'),
        message: translate('projectBrowser.removeConfirm', { name: projectTitle(project) }),
        confirmLabel: translate('projectBrowser.removeAction'),
        cancelLabel: translate('projectBrowser.cancel')
    });
    if (!confirmed) return;
    await runConfirmed(button, () => state.onRemoveImported(project));
}

async function requestClearImported(button) {
    if (!state.onClearImported) return;
    const count = state.projects.filter(project => project.imported).length;
    const confirmed = await confirmDialog({
        title: translate('projectBrowser.clearTitle'),
        message: translate('projectBrowser.clearConfirm', { count }),
        confirmLabel: translate('projectBrowser.clearAction'),
        cancelLabel: translate('projectBrowser.cancel')
    });
    if (!confirmed) return;
    await runConfirmed(button, () => state.onClearImported(), removeAllImportedProjects);
}

/**
 * Adds a project to the open browser (used after a successful PC import).
 * An entry with the same storage id replaces the previous one, so re-importing
 * a project updates its card instead of duplicating it.
 * @param {object} project - Catalog entry, with `imported` and `storageId` set.
 * @param {{reveal?: boolean}} [options] - Reveal the new card (runtime import).
 * @returns {HTMLElement|null} The new card, so the caller can mark it selected.
 */
export function addProject(project, options = {}) {
    return addProjects([project], options)[0] ?? null;
}

/**
 * Adds several projects with a single round of filters, storage estimate and
 * translations, instead of repeating them for every saved project at startup.
 * @param {object[]} projects - Catalog entries, with `imported` and `storageId` set.
 * @param {{reveal?: boolean}} [options] - Reveal the new cards (runtime import).
 * @returns {Array<HTMLElement|null>} The new cards, in the same order.
 */
export function addProjects(projects, { reveal = false } = {}) {
    const list = Array.isArray(projects) ? projects : [];
    if (list.length === 0) return [];

    const container = document.getElementById('project-browser-results');
    const cards = list.map(project => {
        const previous = project.imported && project.storageId
            ? state.projects.find(entry => entry.imported && entry.storageId === project.storageId)
            : null;
        if (previous) removeProjectData(previous.id);

        state.projects.push(project);
        return container ? container.appendChild(buildCard(project)) : null;
    });

    if (reveal) resetFilters();
    applyFilters();
    updateStorageBar();
    refreshTranslations();
    return cards;
}

/**
 * Drops a project from the in-memory list and the DOM, without re-rendering.
 * @param {string} projectId
 */
function removeProjectData(projectId) {
    const index = state.projects.findIndex(project => project.id === projectId);
    if (index !== -1) state.projects.splice(index, 1);

    const entry = state.cards.get(projectId);
    if (entry) {
        entry.card.remove();
        state.cards.delete(projectId);
    }
}

/**
 * Removes a project and its card from the browser.
 * @param {string} projectId
 */
export function removeProject(projectId) {
    removeProjectData(projectId);
    applyFilters();
    updateStorageBar();
}

function buildFilters() {
    const container = document.getElementById('project-browser-filters');
    if (!container) return;
    container.replaceChildren(
        buildFilterGroup({
            labelKey: 'projectBrowser.difficulty',
            stateKey: 'activeDifficulty',
            options: DIFFICULTY_OPTIONS
        }),
        buildFilterGroup({
            labelKey: 'projectBrowser.origin',
            stateKey: 'activeOrigin',
            options: ORIGIN_OPTIONS
        }),
        buildFilterGroup({
            labelKey: 'projectBrowser.device',
            stateKey: 'activeDevice',
            options: DEVICE_OPTIONS
        })
    );
}

function buildSortControl() {
    const select = document.getElementById('project-browser-sort');
    if (!select) return;

    select.replaceChildren();
    SORT_OPTIONS.forEach(option => {
        const item = createElement('option', '', option.fallback);
        item.value = option.value;
        item.setAttribute('data-i18n', option.i18n);
        select.appendChild(item);
    });
    select.value = state.sort;

    // The select only offers the presets above; sortProjects falls back to the
    // catalog order if its value is ever something else.
    select.addEventListener('change', () => {
        state.sort = select.value;
        applyFilters();
    });
}

function buildCards() {
    const container = document.getElementById('project-browser-results');
    if (!container) return;
    container.replaceChildren();
    state.cards.clear();
    state.projects.forEach(project => container.appendChild(buildCard(project)));
}

function projectMatches(project) {
    if (state.activeDifficulty && projectDifficulty(project) !== state.activeDifficulty) return false;
    if (state.activeOrigin && projectOrigin(project) !== state.activeOrigin) return false;
    if (state.activeDevice && projectTargetDevice(project) !== state.activeDevice) return false;

    const query = state.query.trim().toLowerCase();
    if (!query) return true;
    const haystack = [
        project.name,
        projectTitle(project),
        projectArtist(project),
        project.creator,
        projectDescription(project)
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(query);
}

function isPlayerLoading() {
    return typeof state.isProjectLoading === 'function' && state.isProjectLoading();
}

/**
 * Keeps imported ids unique without breaking re-imports: importing an archive
 * whose manifest id is already saved reuses that project's browser id.
 * @param {string} archiveId
 */
function uniqueIdForImport(archiveId) {
    const previous = state.projects.find(project => project.imported && project.storageId === archiveId);
    if (previous) return previous.id;
    return createUniqueProjectId(archiveId, new Set(state.projects.map(project => project.id)));
}

function setImportBusy(busy) {
    const button = document.getElementById('project-browser-import');
    if (button) button.disabled = busy;
}

function notifyImportBusy() {
    showNotification(translate('projectBrowser.importBusy'), 'info', 4000);
}

/**
 * Imports a project .zip chosen on the PC and hands it to the player.
 * The picker stays open (and the button disabled) while the archive is read, so
 * a malformed file leaves the list on screen; it closes only once the archive is
 * valid, because the player's loading overlay renders behind the modal.
 * The loader reports its own failures; this reports archive/parse errors.
 * @param {File|ArrayBuffer} file
 */
async function handleProjectZipFile(file) {
    if (!file) return;
    if (isPlayerLoading()) {
        notifyImportBusy();
        return;
    }

    setImportBusy(true);
    showNotification(translate('projectBrowser.importing'), 'info', 3000);

    let objectUrls = [];
    // Once the loader is called it owns the URLs: it revokes them if loading
    // fails, and the committed project keeps them otherwise. Revoking here
    // after a successful commit would break the active project's media.
    let handedOff = false;
    try {
        const archive = await readImportedProjectArchive(file);
        const built = buildImportedProject(archive, uniqueIdForImport(archive.manifest.id));
        objectUrls = built.objectUrls;
        if (!state.onImportProject) throw new Error('Project import is not available');

        closeProjectBrowser();
        handedOff = true;
        const loaded = await state.onImportProject(built.project, built.objectUrls, archive);
        if (loaded === false) return; // The loader already explained the failure.
        showNotification(translate('projectBrowser.importSuccess', { name: archive.manifest.name || file.name }), 'success', 5000);
        if (archive.missingAssets.length > 0) {
            showNotification(translate('projectBrowser.importMissingAssets'), 'warning', 6000);
        }
    } catch (error) {
        if (!handedOff) revokeObjectUrls(objectUrls);
        showNotification(translate('projectBrowser.importError', { error: error.message }), 'error', 6000);
    } finally {
        setImportBusy(false);
    }
}

/**
 * Moves the cards into the sorted order, touching the DOM only when the order
 * actually changed: moving an expanded card would reload its tutorial video.
 */
function reorderCards() {
    const container = document.getElementById('project-browser-results');
    if (!container) return;

    const ordered = sortProjects(state.projects)
        .map(project => state.cards.get(project.id)?.card)
        .filter(Boolean);
    const current = container.children;
    if (current.length === ordered.length && ordered.every((card, index) => current[index] === card)) return;

    // appendChild moves an existing node instead of duplicating it.
    ordered.forEach(card => container.appendChild(card));
}

function applyFilters() {
    let visible = 0;
    state.cards.forEach(entry => {
        const matches = projectMatches(entry.project);
        entry.card.hidden = !matches;
        if (matches) visible += 1;
    });
    reorderCards();
    const empty = document.getElementById('project-browser-empty');
    if (empty) empty.hidden = visible !== 0;
}

let controlsBound = false;

function bindControls() {
    if (controlsBound) return;
    controlsBound = true;

    document.getElementById('open-project-browser')?.addEventListener('click', openProjectBrowser);
    document.getElementById('project-browser-close')?.addEventListener('click', closeProjectBrowser);

    const zipInput = document.getElementById('project-browser-zip-input');
    document.getElementById('project-browser-import')?.addEventListener('click', () => {
        if (isPlayerLoading()) {
            notifyImportBusy();
            return;
        }
        zipInput?.click();
    });
    zipInput?.addEventListener('change', event => {
        handleProjectZipFile(event.target.files?.[0]);
        event.target.value = '';
    });

    const clearButton = document.getElementById('project-browser-clear-imports');
    clearButton?.addEventListener('click', () => requestClearImported(clearButton));

    const search = document.getElementById('project-browser-search');
    if (search) {
        search.addEventListener('input', () => {
            state.query = search.value;
            applyFilters();
        });
    }

    const dialog = document.getElementById('project-browser');
    if (dialog) {
        // Click on the backdrop (the dialog element itself, outside the panel).
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog) closeProjectBrowser();
        });
        // Every way of closing (button, Escape, backdrop, a selection) ends here.
        dialog.addEventListener('close', handleBrowserClosed);
    }
}

/**
 * Builds the project browser from the static catalog.
 * @param {object[]} projects
 * @param {object} [callbacks]
 * @param {(project: object, card: HTMLElement) => void} [callbacks.onSelect] - Loads the project.
 * @param {(project: object, objectUrls: string[], archive: object) => Promise<boolean>} [callbacks.onImportProject] -
 *   Loads a project imported from a .zip chosen on the PC; `archive` carries the
 *   raw manifest, files and missing-asset list so it can be persisted.
 * @param {() => boolean} [callbacks.isProjectLoading] - Tells whether the player
 *   is busy loading a project, so an import does not get silently dropped.
 * @param {(project: object) => Promise<boolean>} [callbacks.onRemoveImported] -
 *   Deletes a saved project; resolves false to keep the card.
 * @param {() => Promise<boolean>} [callbacks.onClearImported] -
 *   Deletes every saved project; resolves false to keep the cards.
 */
export function initializeProjectBrowser(projects, {
    onSelect = null,
    onImportProject = null,
    isProjectLoading = null,
    onRemoveImported = null,
    onClearImported = null
} = {}) {
    // Copy the catalog: runtime imports must never mutate the shared array.
    state.projects = Array.isArray(projects) ? [...projects] : [];
    state.sort = 'catalog';
    state.onSelect = typeof onSelect === 'function' ? onSelect : null;
    state.onImportProject = typeof onImportProject === 'function' ? onImportProject : null;
    state.isProjectLoading = typeof isProjectLoading === 'function' ? isProjectLoading : null;
    state.onRemoveImported = typeof onRemoveImported === 'function' ? onRemoveImported : null;
    state.onClearImported = typeof onClearImported === 'function' ? onClearImported : null;
    buildFilters();
    buildSortControl();
    buildCards();
    bindControls();
    applyFilters();
    updateStorageBar();
    refreshTranslations();
}

/** Tells the rest of the app (e.g. the Launchpad top row) that the browser opened or closed. */
function notifyBrowserChange(open) {
    window.dispatchEvent(new CustomEvent('project-browser-change', { detail: { open } }));
}

/**
 * Opens the project browser dialog.
 */
export function openProjectBrowser() {
    updateStorageBar();
    openDialog(document.getElementById('project-browser'));
    document.getElementById('project-browser-search')?.focus();
    notifyBrowserChange(true);
}

/** Cleanup after the browser closed, whatever closed it (its 'close' event). */
function handleBrowserClosed() {
    collapseAll();
    setLaunchpadFocus(null);
    notifyBrowserChange(false);
}

/**
 * Closes the project browser dialog and stops any playing tutorial.
 */
export function closeProjectBrowser() {
    closeDialog(document.getElementById('project-browser'));
}

/** @returns {boolean} True while the project browser dialog is open. */
export function isProjectBrowserOpen() {
    return isDialogOpen(document.getElementById('project-browser'));
}

/** Closes the browser and loads the project (its "Select project" button, or Right on the Launchpad). */
function selectProject(project, card) {
    closeProjectBrowser();
    if (state.onSelect) state.onSelect(project, card);
}

/** The cards on screen, in their displayed order (filters and sorting applied). */
function visibleEntries() {
    const byCard = new Map([...state.cards.values()].map(entry => [entry.card, entry]));
    const results = document.getElementById('project-browser-results');
    return [...(results?.children ?? [])].map(card => byCard.get(card)).filter(entry => entry && !entry.card.hidden);
}

function setLaunchpadFocus(entry) {
    launchpadFocusId = entry ? entry.project.id : null;
    state.cards.forEach(other => other.card.classList.toggle('launchpad-focus', other === entry));
    if (entry) {
        entry.card.scrollIntoView?.({ block: 'nearest' });
        entry.summary.focus?.({ preventScroll: true });
    }
}

/**
 * Moves the Launchpad selection to the previous (-1) or next (+1) visible card.
 * The first move starts from the loaded project, or from the first card.
 * @param {number} delta
 * @returns {boolean} False when the browser is closed or shows no project.
 */
export function moveProjectBrowserSelection(delta) {
    if (!isProjectBrowserOpen()) return false;
    const entries = visibleEntries();
    if (entries.length === 0) return false;
    let index = entries.findIndex(entry => entry.project.id === launchpadFocusId);
    if (index < 0) {
        const loaded = entries.findIndex(entry => entry.card.classList.contains('selected'));
        index = loaded >= 0 ? loaded : (delta > 0 ? 0 : entries.length - 1);
    } else {
        index = Math.min(entries.length - 1, Math.max(0, index + delta));
    }
    setLaunchpadFocus(entries[index]);
    return true;
}

/**
 * Loads the project picked with the Launchpad arrows, exactly like its
 * "Select project" button: the browser closes, then the project loads.
 * @returns {boolean} False when the browser is closed or nothing is picked.
 */
export function openProjectBrowserSelection() {
    const entry = launchpadFocusId ? state.cards.get(launchpadFocusId) : null;
    if (!isProjectBrowserOpen() || !entry || entry.card.hidden) return false;
    selectProject(entry.project, entry.card);
    return true;
}

/**
 * Returns the card element for a project, so the project loader can highlight
 * the active project.
 * @param {string} projectId
 * @returns {HTMLElement|null}
 */
export function getProjectCardElement(projectId) {
    return state.cards.get(projectId)?.card || null;
}
