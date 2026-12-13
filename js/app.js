/**
 * LAUNCHPAD PWA - APPLICATION ENTRY POINT (app.js)
 *
 * Composition root: wires modules together and runs the startup sequence.
 * It holds no application state and exports nothing; runtime state lives in
 * projectState.js, so no module ever needs to import the entry point.
 */

import { audioEngine } from './audio.js';
import { Visualizer } from './visualizer.js';
import { initMidi } from './midi.js';
import { initializeVisualizerControls } from './visualizer-controls.js';
import { initializeBackgroundControls } from './background.js';
import {
    loadProject,
    loadProjectFromObject,
    isProjectLoading,
    initializeBackgroundMenu,
    restoreProjectAppearance,
    markProjectButtonSelected
} from './project.js';
import { initializeProjectBrowser, getProjectCardElement, addProject, addProjects, removeProject } from './projectBrowser.js';
import {
    loadImportedProjectEntries,
    buildImportedRuntimeProject,
    persistImportedProject,
    removeSavedImportedProject,
    clearSavedImportedProjects
} from './importedProjects.js';
import { initializeSingleInstanceGuard } from './singleInstance.js';
import { getActiveProject } from './projectState.js';
import { bindStaticUIEvents } from './ui.js';
import { initializePersonalizeLaunchpadMenu } from './launchpadAppearance.js';
import { getTranslation, initializeLanguageControls } from './i18n.js';
import { showNotification } from './notifications.js';
import { initInteraction, setTopRowHandlers } from './interaction.js';
import { handleLeftColumnPress, handleTopRowPress, syncTopRowLights } from './topRowControls.js';
import { stopAnimationLoop, startAnimationLoop } from './lights.js';
import { setVisualizer } from './visualizerManager.js';
import { registerListener, removeListener } from './eventCleanup.js';
import { initVisibilityManager, onVisibilityChange } from './visibilityManager.js';
import { initLaunchpadView } from './launchpadView.js';
import { loadStaticCatalog } from './staticCatalog.js';
import { loadProjectCreator } from './creatorLoader.js';
import { debug, logger } from './logger.js';
import { isDebugSettingEnabled } from './settings.js';

// Initialize visibility manager early to catch all visibility changes
initVisibilityManager();

// ----------------------------------------------------------------------------
// STARTUP STEPS
// ----------------------------------------------------------------------------

function initCoreUi() {
    initInteraction();
    bindStaticUIEvents({
        onResetProjectAppearance: () => {
            restoreProjectAppearance();
            showNotification(getTranslation('notification.appearanceReset'), 'success');
        }
    });
    initLaunchpadView();
    setTopRowHandlers({ press: handleTopRowPress, pressLeft: handleLeftColumnPress, sync: syncTopRowLights });
    registerListener(window, 'project-browser-change', syncTopRowLights);
    registerListener(window, 'sidebar-change', syncTopRowLights);
    syncTopRowLights();
    initializeBackgroundControls();

    document.getElementById('toggle-project-creator')?.addEventListener('click', async () => {
        try {
            const creator = await loadProjectCreator();
            creator.openCreator();
        } catch (error) {
            logger.error('[App] Failed to load Studio Creator module:', error);
            showNotification(getTranslation('creator.loadError'), 'error');
        }
    });

    // Reflect dropdowns that start open in the markup on their toggle buttons.
    document.querySelectorAll('.menu-dropdown.open').forEach(dropdown => {
        const toggleButton = dropdown.closest('.menu-item')?.querySelector('.menu-toggle');
        if (toggleButton) toggleButton.classList.add('active');
    });
}

/**
 * Loads a built-in project, or rebuilds a saved imported one with fresh object
 * URLs (they do not survive a restart).
 * @param {object} project - Project-browser entry.
 * @param {HTMLElement} card
 */
async function openProjectFromBrowser(project, card) {
    if (!project.imported) {
        await loadProject(project.configPath, card);
        return;
    }

    let built;
    try {
        built = buildImportedRuntimeProject(project);
    } catch (error) {
        logger.error('[App] Unable to reopen the saved project:', error);
        showNotification(getTranslation('projectBrowser.restoreError'), 'error');
        return;
    }

    // The loader owns the URLs and revokes them when the load does not commit.
    await loadProjectFromObject(built.project, card, null, built.objectUrls);
}

/**
 * Loads an imported project, then copies its archive into IndexedDB so it is
 * still listed after a restart. A storage failure only costs persistence: the
 * project stays playable for this session.
 * @param {object} project - Playable project (packaged assets as object URLs).
 * @param {string[]} objectUrls
 * @param {{manifest: object, fileMap: Map, sourceName: string, missingAssets: string[]}} archive
 * @returns {Promise<boolean>}
 */
async function importProjectFromBrowser(project, objectUrls, archive) {
    const loaded = await loadProjectFromObject(project, null, null, objectUrls);
    if (loaded === false) return false;

    const { record, persisted } = await persistImportedProject(archive);
    if (!persisted) {
        showNotification(getTranslation('projectBrowser.importNotSaved'), 'warning', 6000);
    }

    const card = addProject({
        ...archive.manifest,
        id: project.id,
        imported: true,
        storageId: record.id,
        persisted,
        record
    }, { reveal: true });
    // The player loaded the project before the card existed, so it could not
    // highlight it. Mark the new card now and let project.js own the highlight
    // from here on, so loading another project clears it.
    markProjectButtonSelected(card);
    return true;
}

/**
 * Deletes a saved imported project. If it is the active one, playback keeps
 * working from the in-memory buffers until another project is loaded.
 * @param {object} project - Project-browser entry.
 * @returns {Promise<boolean>} False when the card must stay (storage error).
 */
async function removeImportedProject(project) {
    if (!(await removeSavedImportedProject(project))) {
        showNotification(getTranslation('projectBrowser.removeError'), 'error');
        return false;
    }

    removeProject(project.id);
    const active = getActiveProject();
    const key = active?.project?.storageId === project.storageId
        ? 'projectBrowser.removeSuccessActive'
        : 'projectBrowser.removeSuccess';
    showNotification(getTranslation(key).replace('{name}', project.name || ''), 'success');
    return true;
}

/**
 * Deletes every saved imported project. An active imported project keeps playing
 * until another one is loaded.
 * @returns {Promise<boolean>} False when the cards must stay (storage error).
 */
async function clearImportedProjects() {
    if (!(await clearSavedImportedProjects())) {
        showNotification(getTranslation('projectBrowser.clearError'), 'error');
        return false;
    }

    const key = getActiveProject()?.project?.imported
        ? 'projectBrowser.clearSuccessActive'
        : 'projectBrowser.clearSuccess';
    showNotification(getTranslation(key), 'success');
    return true;
}

/**
 * Loads the static catalog, the imported projects saved in the browser, and the
 * menus that depend on them.
 * @returns {Promise<object|null>} The catalog, or null if it could not be loaded.
 */
async function initCatalogMenus() {
    try {
        const catalog = await loadStaticCatalog();

        initializeBackgroundMenu(catalog.videos);
        initializeProjectBrowser(catalog.projects, {
            onSelect: openProjectFromBrowser,
            onImportProject: importProjectFromBrowser,
            isProjectLoading,
            onRemoveImported: removeImportedProject,
            onClearImported: clearImportedProjects
        });

        // IndexedDB is read after the built-in menus exist, so a slow or blocked
        // storage can never delay the app shell. Saved projects are appended as
        // soon as the read completes.
        loadImportedProjectEntries(catalog.projects)
            .then(({ entries, skipped }) => {
                if (skipped > 0) {
                    logger.warn(`[App] Skipped ${skipped} unreadable imported project(s).`);
                }
                addProjects(entries);
            })
            .catch(error => {
                logger.error('[App] Unable to read the imported projects:', error);
                showNotification(getTranslation('projectBrowser.storageUnavailable'), 'warning', 6000);
            });

        initializePersonalizeLaunchpadMenu(catalog.skins);
        return catalog;
    } catch (error) {
        logger.error('[App] Unable to load static data for menus:', error);
        return null;
    }
}

function initAnimationLifecycle() {
    // Stop the animation loop while the tab is hidden to save CPU/GPU.
    onVisibilityChange((isVisible) => {
        if (isVisible) {
            startAnimationLoop();
        } else {
            stopAnimationLoop();
        }
    });
    registerListener(window, 'beforeunload', stopAnimationLoop);
}

/**
 * Creates the AudioContext. Must run inside a user gesture.
 * @returns {Promise<boolean>} True on success.
 */
async function initAudioEngine() {
    try {
        await audioEngine.init();
        return true;
    } catch (error) {
        logger.error('[App] Audio initialization failed:', audioEngine.getInitError() || error);
        showNotification(getTranslation('audio.initError'), 'error');
        return false;
    }
}

/**
 * The visualizer depends on the AnalyserNode created by `audioEngine.init()`.
 */
function initVisualizer() {
    try {
        const visualizer = new Visualizer(
            audioEngine.getAnalyser(),
            document.getElementById('visualizer-canvas-top'),
            document.getElementById('visualizer-canvas-bottom')
        );
        visualizer.draw();
        setVisualizer(visualizer);
        initializeVisualizerControls();
    } catch (error) {
        logger.error('[App] Unable to initialize visualizer:', error);
    }
}

/**
 * Loads the first catalog project and the MIDI system in parallel.
 * @param {Promise<object|null>} catalogPromise
 */
async function loadInitialProjectAndMidi(catalogPromise) {
    const midiPromise = initMidi().catch(error => logger.error('[App] MIDI initialization failed:', error));
    const catalog = await catalogPromise;
    const firstProject = catalog?.projects?.[0];

    if (firstProject) {
        debug('Loading initial project after interaction...');
        const firstProjectCard = getProjectCardElement(firstProject.id);
        await Promise.all([loadProject(firstProject.configPath, firstProjectCard), midiPromise]);
        debug('Initial project and MIDI system loaded.');
    } else {
        await midiPromise;
    }
}

/**
 * Browsers only allow audio after a user gesture, so the first click/touch
 * unlocks audio and then loads the initial content. If audio fails, the
 * listeners stay registered so the next interaction retries the unlock; the
 * initial content is requested only once either way.
 * @param {Promise<object|null>} catalogPromise
 */
function initFirstInteractionUnlock(catalogPromise) {
    const overlay = document.getElementById('audio-unlock-overlay');
    let audioUnlocked = false;
    let unlockInProgress = false;
    let initialContentRequested = false;

    const handleGesture = async () => {
        if (audioUnlocked || unlockInProgress) return;
        unlockInProgress = true;

        const progressText = overlay?.querySelector('p');
        if (progressText) {
            progressText.textContent = getTranslation('overlay.loading').replace('{progress}', '0');
        }

        try {
            audioUnlocked = await initAudioEngine();
        } finally {
            unlockInProgress = false;
        }

        // Hide the overlay so the app stays usable even if audio failed.
        overlay?.classList.add('hidden');

        if (audioUnlocked) {
            removeListener(document, 'click', handleGesture);
            removeListener(document, 'touchstart', handleGesture);
            initVisualizer();
        }

        if (!initialContentRequested) {
            initialContentRequested = true;
            await loadInitialProjectAndMidi(catalogPromise);
        }
    };

    registerListener(document, 'click', handleGesture);
    registerListener(document, 'touchstart', handleGesture);
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    // Relative URL so the SW works regardless of the deployment subdirectory.
    const swUrl = isDebugSettingEnabled() ? './service-worker.js?debug=1' : './service-worker.js';
    const register = () => {
        navigator.serviceWorker.register(swUrl)
            .then(registration => debug('Service Worker registered: ', registration))
            .catch(error => logger.error('[App] Service Worker registration failed: ', error));
    };

    if (document.readyState === 'complete') {
        register();
    } else {
        registerListener(window, 'load', register);
    }
}

// ----------------------------------------------------------------------------
// MAIN ENTRY POINT
// ----------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
    initializeSingleInstanceGuard();
    initCoreUi();
    const catalogPromise = initCatalogMenus();
    initFirstInteractionUnlock(catalogPromise);
    initAnimationLifecycle();
    await initializeLanguageControls();

    await catalogPromise;
    registerServiceWorker();
});
