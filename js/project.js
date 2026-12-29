/**
 * PROJECT MANAGEMENT (project.js)
 * Populates background and project menus and loads project configuration,
 * sounds, and associated Launchpad cover.
 */

import { audioEngine } from './audio.js';
import { getTranslation, translate } from './i18n.js';
import { showNotification } from './notifications.js';
import { createDefaultAppearance } from './appearanceModel.js';
import {
    applySkin,
    applyIcon,
    applyBackground,
    applyVisualizer,
    applyLayout,
    applyAppearance
} from './appearance.js';
import { getActiveProject, commitProject, beginLoadingProject, markProjectLoadError } from './projectState.js';
import { changeSoundSet, resetPadStepCounters } from './interaction.js';
import { stopAnimationLoop, startAnimationLoop } from './lights.js';
import { validateProject, getErrorSummary } from './projectValidator.js';
import { normalizeProjectData, collectSoundUrls, assignStepBuffers } from './projectModel.js';
import { setCustomAnimations } from './customAnimations.js';
import { closeTutorial, syncTutorialButton } from './tutorial.js';
import { revokeObjectUrls } from './projectZip.js';
import { debug, logger } from './logger.js';
import { PROJECT_LOADING_TIMEOUT_MS } from './constants.js';

let activeProjectLoad = null;
let selectedProjectButton = null;
// Incremented by every load; a load whose id is no longer current was
// abandoned (timed out) and must not touch the UI anymore.
let loadSequence = 0;
// Blob URLs owned by the project currently loaded from a .zip chosen on the PC.
// They are revoked as soon as another project replaces it.
let importedObjectUrls = [];

/**
 * A project load failure, classified so the user gets a translated message
 * (`project.error.<kind>`) instead of a raw technical one.
 */
export class ProjectLoadError extends Error {
    /**
     * @param {'offline'|'http'|'json'|'validation'|'timeout'|'unknown'} kind
     * @param {string} message - Technical message (for logs).
     * @param {object} [options]
     * @param {string} [options.details] - User-facing details (e.g. validation summary).
     * @param {*} [options.cause]
     */
    constructor(kind, message, { details = '', cause } = {}) {
        super(message, { cause });
        this.name = 'ProjectLoadError';
        this.kind = kind;
        this.details = details;
    }
}

/**
 * Translated, user-facing description of a load failure.
 * @param {Error} error
 * @returns {string}
 */
export function describeProjectLoadError(error) {
    if (!(error instanceof ProjectLoadError)) {
        return translate('project.error.unknown', { details: error?.message || '' });
    }
    if (error.kind === 'offline') return getTranslation('error.offline');
    return translate(`project.error.${error.kind}`, { details: error.details });
}

/**
 * Rejects with a 'timeout' ProjectLoadError if `promise` does not settle in time.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
function withLoadTimeout(promise, timeoutMs) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ProjectLoadError('timeout', `Project loading timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function isOfflineResponse(response) {
    if (response.status !== 503) return false;
    try {
        return (await response.json())?.error === 'offline';
    } catch (_) {
        return false;
    }
}

/**
 * Fetches a project JSON configuration from a remote or local URL.
 * @param {string} configPath - URL or path to the project JSON.
 * @returns {Promise<object>} The parsed (not yet validated) project.
 * @throws {ProjectLoadError}
 */
async function fetchProjectJson(configPath) {
    let response;
    try {
        response = await fetch(configPath);
    } catch (error) {
        throw new ProjectLoadError('http', `Network error loading ${configPath}`, { cause: error });
    }
    if (!response.ok) {
        if (await isOfflineResponse(response)) {
            throw new ProjectLoadError('offline', `Offline: ${configPath}`);
        }
        throw new ProjectLoadError('http', `HTTP ${response.status} loading ${configPath}`);
    }

    try {
        return await response.json();
    } catch (error) {
        throw new ProjectLoadError('json', `Invalid JSON in ${configPath}`, { cause: error });
    }
}

/**
 * Loads project media and audio assets, showing overall progress on the
 * loading overlay. Visual assets are applied as they load; decoded samples are
 * attached to the (not yet committed) runtime project's steps.
 * @param {import('./projectModel.js').RuntimeProject} runtimeProject - Output of normalizeProjectData.
 * @param {HTMLElement|null} progressText - Loading overlay text, if any.
 * @param {function(): boolean} isCurrentLoad - False once the load was abandoned (timed out).
 * @returns {Promise<void>}
 */
async function loadProjectAssets(runtimeProject, progressText, isCurrentLoad) {
    const { appearance } = runtimeProject;
    const soundUrls = collectSoundUrls(runtimeProject);
    // An empty reference is applied too: it clears what the previous project set.
    const visuals = [
        [appearance.skin, applySkin],
        [appearance.icon, applyIcon],
        [appearance.background, applyBackground]
    ];
    const total = Math.max(soundUrls.length + visuals.filter(([reference]) => reference).length, 1);
    let soundsLoaded = 0;
    let visualsLoaded = 0;

    const showProgress = () => {
        if (!progressText || !isCurrentLoad()) return;
        const progress = Math.min(Math.round(((soundsLoaded + visualsLoaded) / total) * 100), 100);
        progressText.textContent = translate('overlay.loading', { progress });
    };

    const sounds = audioEngine.loadBuffers(soundUrls, (loadedCount) => {
        soundsLoaded = loadedCount;
        showProgress();
    }).then((buffersByUrl) => {
        assignStepBuffers(runtimeProject, buffersByUrl);
    }).catch((error) => {
        logger.error('[Project] Audio loading error:', error);
        showNotification(getTranslation('project.error.audio'), 'warning');
    });

    // Visuals of an abandoned load must never repaint over the appearance
    // already restored for the active project.
    const images = visuals.map(async ([reference, apply]) => {
        if (!isCurrentLoad()) return;
        await apply(reference);
        if (reference) {
            visualsLoaded++;
            showProgress();
        }
    });

    await Promise.all([sounds, ...images]);
    if (!isCurrentLoad()) return;
    showProgress();

    applyVisualizer(appearance.visualizer);
    applyLayout(appearance.rotation, appearance.size);
}

/**
 * Dynamically populates the background video menu.
 * @param {string[]} videoFiles - An array of video file names.
 */
export function initializeBackgroundMenu(videoFiles) {
    const backgroundMenu = document.getElementById('background-menu');
    const videoControls = backgroundMenu.querySelector('.media-controls');

    videoFiles.forEach(videoFile => {
        const button = document.createElement('button');
        button.className = 'menu-option';
        button.setAttribute('data-background', videoFile);
        button.textContent = videoFile.replace(/\.[^.]+$/, '');
        button.onclick = () => {
            if (button.classList.contains('selected')) return;
            applyBackground(videoFile);
        };
        backgroundMenu.insertBefore(button, videoControls);
    });
}

/**
 * Loads a project, its sounds, and sets the associated background.
 * @param {string} configPath - Path to the project configuration JSON file.
 * @param {HTMLElement|null} button - Card to mark as selected.
 * @returns {Promise<boolean>} True when the project was committed.
 */
export function loadProject(configPath, button) {
    return startProjectLoad(() => fetchProjectJson(configPath), { button, configPath });
}

/**
 * Loads a project whose configuration and samples come from the user's PC
 * (a .zip imported from the project browser) instead of a fetched config path.
 * @param {object} project - Project configuration, with any packaged asset
 *   already resolved to an object URL (see buildPlayableViewProject).
 * @param {HTMLElement|null} [button] - Card to mark as selected, if any.
 * @param {string[]} [objectUrls] - Blob URLs owned by this project.
 * @returns {Promise<boolean>} True when the project was committed.
 */
export function loadProjectFromObject(project, button = null, objectUrls = []) {
    return startProjectLoad(() => project, { button, objectUrls });
}

/**
 * Whether a project load is currently in flight.
 * @returns {boolean}
 */
export function isProjectLoading() {
    return activeProjectLoad !== null;
}

/**
 * Starts a load unless one is already running. A dropped request is a failure
 * for its caller (not the result of someone else's load), and releases the
 * blob URLs it brought.
 * @param {function(): (object|Promise<object>)} getProject - Resolves the raw project JSON.
 * @param {{button?: HTMLElement|null, configPath?: string, objectUrls?: string[]}} options
 * @returns {Promise<boolean>} True when the project was committed.
 */
function startProjectLoad(getProject, options) {
    if (activeProjectLoad) {
        debug('[Project] A project is already loading; ignoring the new request.');
        revokeObjectUrls(options.objectUrls ?? []);
        return Promise.resolve(false);
    }

    activeProjectLoad = runProjectLoad(getProject, options)
        .finally(() => {
            activeProjectLoad = null;
        });
    return activeProjectLoad;
}

/**
 * Commits a fully loaded project and updates the selection and playback state.
 * @param {import('./projectModel.js').RuntimeProject} runtimeProject
 * @param {HTMLElement|null} button
 * @param {string[]} objectUrls - Blob URLs the committed project keeps using.
 */
function commitLoadedProject(runtimeProject, button, objectUrls) {
    commitProject(runtimeProject);
    setCustomAnimations('project', runtimeProject.animations);
    markProjectButtonSelected(button);

    debug(`Project "${runtimeProject.project.name}" loaded.`);
    resetPadStepCounters();
    changeSoundSet(0);
    syncTutorialButton();

    revokeObjectUrls(importedObjectUrls);
    importedObjectUrls = objectUrls;
}

function showLoadingOverlay(overlay, progressText) {
    if (!overlay) return;
    overlay.classList.remove('hidden');
    if (progressText) {
        progressText.textContent = translate('overlay.loading', { progress: 0 });
    }
}

/**
 * Validates, normalizes and loads the assets of a project, without making it
 * active (the active project keeps playing meanwhile).
 * @returns {Promise<import('./projectModel.js').RuntimeProject>}
 */
async function prepareProject(getProject, configPath, progressText, isCurrentLoad) {
    const project = await getProject();
    const validation = validateProject(project);
    if (!validation.isValid) {
        logger.error('[Project] Validation failed:', validation.errors);
        throw new ProjectLoadError('validation', `Invalid project ${configPath || '(imported)'}`, {
            details: getErrorSummary(validation.errors)
        });
    }

    const runtimeProject = normalizeProjectData(project, configPath);
    await loadProjectAssets(runtimeProject, progressText, isCurrentLoad);
    return runtimeProject;
}

/**
 * Loading pipeline shared by fetched and PC-imported projects: loading state,
 * overlay, timeout, atomic commit and failure handling.
 * @param {function(): (object|Promise<object>)} getProject
 * @param {{button?: HTMLElement|null, configPath?: string, objectUrls?: string[]}} options
 * @returns {Promise<boolean>} True when the project was committed.
 */
async function runProjectLoad(getProject, { button = null, configPath = '', objectUrls = [] }) {
    const loadId = ++loadSequence;
    const isCurrentLoad = () => loadId === loadSequence;
    closeTutorial();
    beginLoadingProject();

    const overlay = document.getElementById('audio-unlock-overlay');
    const progressText = overlay ? overlay.querySelector('p') : null;

    try {
        stopAnimationLoop();
        showLoadingOverlay(overlay, progressText);

        const runtimeProject = await withLoadTimeout(
            prepareProject(getProject, configPath, progressText, isCurrentLoad),
            PROJECT_LOADING_TIMEOUT_MS
        );

        // Commit: a single assignment swaps sounds, lights and timing together,
        // and makes the project ready to play.
        commitLoadedProject(runtimeProject, button, objectUrls);
        return true;
    } catch (error) {
        // Nothing was committed, so the previous project (if any) is intact:
        // put its visuals back, since assets of the failed one may have been applied.
        revokeObjectUrls(objectUrls);
        restoreProjectAppearance();
        markProjectLoadError(error);
        showNotification(describeProjectLoadError(error), 'error');
        return false;
    } finally {
        if (overlay) {
            overlay.classList.add('hidden');
        }
        startAnimationLoop();
    }
}

/**
 * Moves the "selected" highlight in the project browser to the given card.
 * Called by every load, and by app.js for an imported project, whose card is
 * created only after the player has already committed it.
 * @param {HTMLElement|null} button
 */
export function markProjectButtonSelected(button) {
    selectedProjectButton?.classList.remove('selected');
    selectedProjectButton = button;
    button?.classList.add('selected');
}

/**
 * Restores the active project's original visual appearance (background, skin, icon, visualizer).
 * Used when the user clicks "Ripristina aspetto progetto" or exits the editor.
 * @returns {boolean} True if a project appearance was restored, false if reset to defaults.
 */
export function restoreProjectAppearance() {
    const activeProject = getActiveProject();
    if (!activeProject) {
        // No project: clear the visuals but leave rotation/size to the user preference.
        applyAppearance(createDefaultAppearance());
        return false;
    }

    applyAppearance(activeProject.appearance);
    return true;
}
