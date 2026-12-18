/**
 * IMPORTED PROJECT STORE (importedProjectStore.js)
 *
 * Persists projects imported from a .zip in IndexedDB, so they survive an app
 * restart. The archive contents are copied into browser storage at import time:
 * deleting, moving or renaming the original file/folder on the PC afterwards
 * does not affect the saved project. Clearing site data (or the browser evicting
 * storage under pressure) removes them instead.
 *
 * Only raw blobs and the manifest are stored: object URLs are session-scoped and
 * must be rebuilt (see importedProjects.js).
 */

const DB_NAME = 'launchpad-imported-projects';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
/** A storage request that never settles must not leave the app waiting forever. */
const OPEN_TIMEOUT_MS = 5000;

/** @type {Promise<IDBDatabase>|null} */
let databasePromise = null;

function openDatabase() {
    if (databasePromise) return databasePromise;

    databasePromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB is not available'));
            return;
        }

        let settled = false;
        const settle = (callback, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            callback(value);
        };

        const request = indexedDB.open(DB_NAME, DB_VERSION);
        // Declared before the handlers so a synchronously fired event can never
        // hit the temporal dead zone.
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            databasePromise = null;
            reject(new Error('Timed out opening the project store'));
        }, OPEN_TIMEOUT_MS);

        request.onupgradeneeded = () => {
            const database = request.result;
            if (!database.objectStoreNames.contains(STORE_NAME)) {
                database.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => {
            const database = request.result;
            if (settled) {
                database.close();
                return;
            }
            settled = true;
            clearTimeout(timer);
            // Another tab asking for a newer schema: release this connection so
            // it can upgrade; the next operation reopens the database.
            database.onversionchange = () => {
                database.close();
                databasePromise = null;
            };
            resolve(database);
        };
        request.onerror = () => settle(reject, request.error || new Error('Unable to open the project store'));
        request.onblocked = () => settle(reject, new Error('Project store upgrade is blocked by another tab'));
    }).catch(error => {
        databasePromise = null;
        throw error;
    });

    return databasePromise;
}

function requestResult(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Project store request failed'));
    });
}

function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Project store transaction failed'));
        transaction.onabort = () => reject(transaction.error || new Error('Project store transaction was aborted'));
    });
}

async function withStore(mode, run) {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, mode);
    const done = transactionDone(transaction);
    // Handled below: a failing request rejects `done` too, and that rejection
    // must not surface as unhandled while the request error is being thrown.
    done.catch(() => {});

    try {
        const result = await run(transaction.objectStore(STORE_NAME));
        await done;
        return result;
    } catch (error) {
        await done.catch(() => {});
        throw error;
    }
}

/**
 * @param {unknown} record
 * @returns {boolean} True for a record written by this module.
 */
function isStoredProject(record) {
    return !!record
        && typeof record.id === 'string'
        && !!record.id
        && !!record.manifest
        && typeof record.manifest === 'object'
        && Array.isArray(record.files);
}

/**
 * Builds the record persisted in IndexedDB from an imported archive.
 * @param {object} manifest - Project JSON exactly as read from the archive.
 * @param {Map<string, Blob|File>} fileMap - Archive assets by normalized path.
 * @param {string} [sourceName] - Original .zip file name, for diagnostics.
 * @returns {object}
 */
export function createImportedProjectRecord(manifest, fileMap, sourceName = '') {
    const files = [...fileMap.entries()].map(([path, file]) => ({
        path,
        name: (file && file.name) || path.split('/').pop() || path,
        type: (file && file.type) || '',
        blob: file
    }));

    return {
        id: manifest.id,
        manifest: JSON.parse(JSON.stringify(manifest)),
        files,
        importedAt: Date.now(),
        sourceName
    };
}

/**
 * Rebuilds the File a stored record describes. `structuredClone` (and some
 * IndexedDB implementations) can turn a File into a plain Blob and lose its
 * name, so the file is recreated from the name/type stored next to the blob
 * instead of relying on how the browser cloned the object.
 * @param {{path: string, name?: string, type?: string, blob: Blob}} entry
 * @returns {Blob|File}
 */
function restoreStoredFile(entry) {
    const blob = entry.blob;
    if (!blob) return blob;

    const fallbackName = entry.path.split('/').pop() || entry.path;
    const name = entry.name || blob.name || fallbackName;
    const type = entry.type || blob.type || '';

    if (typeof File === 'function') {
        try {
            return new File([blob], name, { type });
        } catch (_) {
            // Fall back to the stored blob if the File constructor is unavailable.
        }
    }
    return blob;
}

/**
 * Rebuilds the path -> file map expected by buildPlayableViewProject().
 * @param {object} record - Stored project record.
 * @returns {Map<string, Blob|File>}
 */
export function createImportedFileMap(record) {
    return new Map(record.files.map(entry => [entry.path, restoreStoredFile(entry)]));
}

/**
 * @returns {Promise<object[]>} Stored projects, newest first. Unreadable records
 *   (e.g. left by an interrupted write) are ignored.
 */
export async function listImportedProjectRecords() {
    const records = await withStore('readonly', store => requestResult(store.getAll()));
    if (!Array.isArray(records)) return [];
    return records
        .filter(isStoredProject)
        .sort((first, second) => (second.importedAt || 0) - (first.importedAt || 0));
}

/**
 * Adds or replaces a stored project (the id is the manifest id).
 * @param {object} record
 */
export async function saveImportedProjectRecord(record) {
    await withStore('readwrite', store => requestResult(store.put(record)));
}

/**
 * @param {string} id - Manifest id used as the store key.
 */
export async function deleteImportedProjectRecord(id) {
    await withStore('readwrite', store => requestResult(store.delete(id)));
}

/**
 * Deletes every saved imported project (the .zip files on the PC are untouched).
 */
export async function clearImportedProjectRecords() {
    await withStore('readwrite', store => requestResult(store.clear()));
}
