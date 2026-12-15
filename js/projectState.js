/**
 * PROJECT STATE (projectState.js)
 *
 * Single owner of the performance runtime state:
 * - the active project, held as ONE normalized object (see `normalizeProjectData`)
 *   and replaced atomically by `commitProject`, so readers can never observe
 *   sounds from one project and lights from another;
 * - whether it can be played right now: not while a project is loading; after
 *   a failed load, only if a previous project is still active;
 * - the current sound page.
 *
 * Serializing loads and timing them out is the job of the loader (project.js);
 * this module records the outcome.
 */

import { debug, logger } from './logger.js';

/** @typedef {import('./projectModel.js').RuntimeProject} RuntimeProject */

/** @type {RuntimeProject|null} */
let activeProject = null;

let ready = false;

/** @type {number|null} Null until the first page selection, so the first change is logged. */
let currentPage = null;

// ----------------------------------------------------------------------------
// Active project
// ----------------------------------------------------------------------------

/**
 * @returns {RuntimeProject|null} The active project, or null before the first successful load.
 */
export function getActiveProject() {
    return activeProject;
}

/**
 * Makes a fully loaded project the active one and marks it ready to play.
 * Must be called only once all of its assets are ready, so a failed load
 * leaves the previous project intact.
 * @param {RuntimeProject} runtimeProject
 */
export function commitProject(runtimeProject) {
    activeProject = runtimeProject;
    ready = true;
    debug('[ProjectState] Project ready');
}

// ----------------------------------------------------------------------------
// Loading status
// ----------------------------------------------------------------------------

/**
 * @returns {boolean} True if the active project can be played with its lights.
 */
export function isProjectReady() {
    return ready;
}

/**
 * Marks the start of a project load.
 */
export function beginLoadingProject() {
    debug('[ProjectState] Project loading started');
    ready = false;
}

/**
 * Marks a project load as failed. Loads commit atomically, so a failure never
 * replaces the active project: if there is one, it is playable again.
 * @param {Error} error
 */
export function markProjectLoadError(error) {
    ready = activeProject !== null;
    logger.error('[ProjectState] Project loading failed:', error);
}

// ----------------------------------------------------------------------------
// Page
// ----------------------------------------------------------------------------

/** @returns {number|null} */
export function getCurrentPage() {
    return currentPage;
}

/** @param {number} pageIndex */
export function setCurrentPage(pageIndex) {
    currentPage = pageIndex;
}

/**
 * Clears all state. Intended for tests.
 */
export function resetProjectState() {
    activeProject = null;
    ready = false;
    currentPage = null;
}
