/**
 * SINGLE INSTANCE GUARD (singleInstance.js)
 *
 * The app is designed to run in one tab: two open instances share IndexedDB but
 * not their in-memory project list, so the second one can show stale data.
 * This guard detects a second tab and warns the user instead of trying to
 * synchronise two UIs.
 *
 * It uses Web Locks, which stays authoritative even while the other tab is
 * frozen or in the background.
 *
 * The warning is informational only: playback is never blocked.
 */

import { openDialog, closeDialog } from './dialog.js';
import { logger } from './logger.js';

const LOCK_NAME = 'launchpad-single-instance';

/** Keeps the lock held for the lifetime of the page. */
function holdLock() {
    return new Promise(() => {});
}

/**
 * Takes the instance lock, or warns when another tab already holds it. After
 * warning, queues a normal request so this tab becomes primary automatically
 * once the other one closes.
 * @param {LockManager} locks
 * @param {() => void} onDuplicate
 */
async function guardWithLocks(locks, onDuplicate) {
    let acquired = false;

    try {
        await locks.request(LOCK_NAME, { ifAvailable: true }, lock => {
            if (!lock) return undefined;
            acquired = true;
            return holdLock();
        });
    } catch (error) {
        logger.error('[SingleInstance] Unable to acquire the instance lock:', error);
        return;
    }

    if (acquired) return;

    onDuplicate();

    try {
        await locks.request(LOCK_NAME, () => holdLock());
    } catch (error) {
        logger.error('[SingleInstance] Unable to queue for the instance lock:', error);
    }
}

/**
 * Shows the "already open in another tab" dialog, once per page.
 * @param {Document} [documentRef]
 */
export function showSingleInstanceWarning(documentRef = globalThis.document) {
    const dialog = documentRef?.getElementById?.('single-instance-dialog');
    if (!dialog) return;

    const dismiss = documentRef.getElementById('single-instance-dismiss');
    if (dismiss && dismiss.dataset.singleInstanceBound !== 'true') {
        dismiss.dataset.singleInstanceBound = 'true';
        dismiss.addEventListener('click', () => closeDialog(dialog));
    }

    openDialog(dialog);
}

/**
 * Starts the single-instance guard. Safe to call once at startup; without
 * Web Locks the app simply runs without the warning.
 * @param {object} [options]
 * @param {LockManager} [options.locks] - Defaults to `navigator.locks`.
 * @param {() => void} [options.onDuplicate] - Defaults to the warning dialog.
 * @returns {boolean} Whether the guard is active.
 */
export function initializeSingleInstanceGuard({
    locks = globalThis.navigator?.locks,
    onDuplicate = showSingleInstanceWarning
} = {}) {
    if (!locks) {
        logger.warn('[SingleInstance] Web Locks are unavailable; skipping the guard.');
        return false;
    }
    guardWithLocks(locks, onDuplicate).catch(error => {
        logger.error('[SingleInstance] Guard failed:', error);
    });
    return true;
}
