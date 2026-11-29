/**
 * IMPORTED PROJECTS (importedProjects.js)
 *
 * Glue between the IndexedDB store and the rest of the app:
 * - at startup, turns stored records into project-browser entries;
 * - when the user opens one, rebuilds its session object URLs from the stored
 *   blobs (object URLs do not survive a restart).
 *
 * Catalog entries are lazy: they keep the stored record and create no URLs, so
 * listing and removing projects never leaks memory or breaks playback.
 */

import { buildPlayableViewProject, readProjectArchive } from './projectZip.js';
import {
    createImportedFileMap,
    createImportedProjectRecord,
    deleteImportedProjectRecord,
    clearImportedProjectRecords,
    listImportedProjectRecords,
    saveImportedProjectRecord
} from './importedProjectStore.js';
import { logger } from './logger.js';

/**
 * Makes a project id unique against the ids already in use, so an imported
 * project can never collide with a built-in one (e.g. a re-exported catalog
 * project) in the browser's card map.
 * @param {string} baseId
 * @param {Set<string>} usedIds
 * @returns {string}
 */
export function createUniqueProjectId(baseId, usedIds) {
    const base = typeof baseId === 'string' && baseId ? baseId : 'imported-project';
    if (!usedIds.has(base)) return base;

    let candidate = `${base}-imported`;
    let counter = 2;
    while (usedIds.has(candidate)) {
        candidate = `${base}-imported-${counter}`;
        counter += 1;
    }
    return candidate;
}

/**
 * Reads the projects saved in the browser and exposes them as project-browser
 * entries. Storage failures are propagated so the caller can tell the user.
 * @param {object[]} [catalogProjects] - Built-in projects whose ids must not be reused.
 * @returns {Promise<{entries: object[], skipped: number}>}
 */
export async function loadImportedProjectEntries(catalogProjects = []) {
    const records = await listImportedProjectRecords();
    const usedIds = new Set(
        catalogProjects.map(project => project?.id).filter(id => typeof id === 'string' && id)
    );

    const entries = [];
    let skipped = 0;

    records.forEach(record => {
        if (typeof record.manifest.id !== 'string' || !record.manifest.id) {
            skipped += 1;
            logger.error('[ImportedProjects] Skipping a stored project without a valid id.');
            return;
        }

        const id = createUniqueProjectId(record.manifest.id, usedIds);
        usedIds.add(id);
        entries.push({
            ...record.manifest,
            id,
            imported: true,
            storageId: record.id,
            record
        });
    });

    return { entries, skipped };
}

/**
 * Reads a .zip chosen on the PC into the archive shape used by persistence and
 * by the player, so the project browser only has to hand over the File.
 * @param {File|Blob} file
 * @param {object} [dependencies]
 * @param {(input: File|Blob) => Promise<{manifest: object, fileMap: Map, missingAssets?: string[]}>} [dependencies.readArchive]
 * @returns {Promise<{manifest: object, fileMap: Map, missingAssets: string[], sourceName: string}>}
 */
export async function readImportedProjectArchive(file, { readArchive = readProjectArchive } = {}) {
    if (!file) throw new Error('No project archive provided');

    const archive = await readArchive(file);
    return {
        manifest: archive.manifest,
        fileMap: archive.fileMap,
        missingAssets: archive.missingAssets || [],
        sourceName: file.name || ''
    };
}

/**
 * Builds a playable project (packaged assets as fresh object URLs) and its
 * project-browser entry. `displayId` must already be unique among the cards.
 * The caller owns the returned URLs and must let the project loader revoke them.
 * @param {{manifest: object, fileMap: Map}} archive
 * @param {string} displayId
 * @returns {{project: object, objectUrls: string[]}}
 */
export function buildImportedProject(archive, displayId) {
    const { project, objectUrls } = buildPlayableViewProject({
        ...archive.manifest,
        id: displayId,
        imported: true,
        storageId: archive.manifest.id
    }, archive.fileMap);

    return { project, objectUrls };
}

/**
 * Rebuilds a playable project (with fresh object URLs) from its stored record.
 * The caller owns the returned URLs and must let the loader revoke them.
 * @param {object} entry - Project-browser entry created by this module.
 * @returns {{project: object, objectUrls: string[]}}
 */
export function buildImportedRuntimeProject(entry) {
    const { project, objectUrls } = buildPlayableViewProject(
        entry.record.manifest,
        createImportedFileMap(entry.record)
    );

    return {
        project: {
            ...project,
            id: entry.id,
            imported: true,
            storageId: entry.storageId
        },
        objectUrls
    };
}

/**
 * Best-effort request for persistent storage. A refusal or failure is harmless:
 * the project is already saved, the browser may simply evict it later.
 * @returns {Promise<void>|undefined}
 */
function requestPersistentStorage() {
    try {
        return globalThis.navigator?.storage?.persist?.();
    } catch (_) {
        return undefined;
    }
}

/**
 * Copies an imported archive into IndexedDB. A storage failure is reported in
 * the result instead of thrown: the project stays playable for this session.
 * @param {{manifest: object, fileMap: Map, sourceName?: string}} archive
 * @param {object} [dependencies]
 * @param {(record: object) => Promise<void>} [dependencies.saveRecord]
 * @param {() => Promise<boolean>|undefined} [dependencies.requestPersist]
 * @returns {Promise<{record: object, persisted: boolean, error?: Error}>}
 */
export async function persistImportedProject(archive, {
    saveRecord = saveImportedProjectRecord,
    requestPersist = requestPersistentStorage
} = {}) {
    const record = createImportedProjectRecord(archive.manifest, archive.fileMap, archive.sourceName);

    try {
        await saveRecord(record);
    } catch (error) {
        logger.error('[ImportedProjects] Unable to persist the imported project:', error);
        return { record, persisted: false, error };
    }

    try {
        await requestPersist?.();
    } catch (_) {
        // Persistence is optional: the record is already stored.
    }

    return { record, persisted: true };
}

/**
 * Deletes a saved imported project. A project imported while storage was
 * unavailable is session-only, so there is nothing to delete for it.
 * @param {object} project - Project-browser entry.
 * @param {object} [dependencies]
 * @param {(id: string) => Promise<void>} [dependencies.deleteRecord]
 * @returns {Promise<boolean>} False when the record could not be deleted.
 */
export async function removeSavedImportedProject(project, {
    deleteRecord = deleteImportedProjectRecord
} = {}) {
    if (project?.persisted === false) return true;

    try {
        await deleteRecord(project.storageId);
        return true;
    } catch (error) {
        logger.error('[ImportedProjects] Unable to delete the imported project:', error);
        return false;
    }
}

/**
 * Deletes every saved imported project.
 * @param {object} [dependencies]
 * @param {() => Promise<void>} [dependencies.clearRecords]
 * @returns {Promise<boolean>} False when the records could not be cleared.
 */
export async function clearSavedImportedProjects({
    clearRecords = clearImportedProjectRecords
} = {}) {
    try {
        await clearRecords();
        return true;
    } catch (error) {
        logger.error('[ImportedProjects] Unable to clear the imported projects:', error);
        return false;
    }
}
