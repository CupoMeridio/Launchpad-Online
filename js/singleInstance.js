/**
 * SINGLE INSTANCE GUARD (singleInstance.js)
 *
 * The app is designed to run in one tab: two open instances share IndexedDB but
 * not their in-memory project list, so the second one can show stale data.
 * This guard detects a second tab and warns the user instead of trying to
 * synchronise two UIs.
 *
 * Web Locks is used when available because it is authoritative even while the
 * other tab is frozen or in the background. BroadcastChannel is the fallback:
 * it probes the other tabs and waits briefly for a reply.
 *
 * The warning is informational only: playback is never blocked.
 */

import { openDialog, closeDialog } from './dialog.js';
import { logger } from './logger.js';

const LOCK_NAME = 'launchpad-single-instance';
const CHANNEL_NAME = 'launchpad-single-instance';
const PROBE_TIMEOUT_MS = 400;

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
 * Probes the other tabs with BroadcastChannel. The channel stays open so this
 * tab can also answer probes from tabs opened later.
 * @param {typeof BroadcastChannel} Channel
 * @param {() => void} onDuplicate
 * @param {number} timeoutMs
 */
function guardWithChannel(Channel, onDuplicate, timeoutMs) {
    let channel;
    try {
        channel = new Channel(CHANNEL_NAME);
    } catch (error) {
        logger.error('[SingleInstance] BroadcastChannel is not available:', error);
        return;
    }

    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let decided = false;
    let timer = null;

    const decide = duplicate => {
        if (decided) return;
        decided = true;
        if (timer !== null) clearTimeout(timer);
        if (duplicate) onDuplicate();
    };

    channel.onmessage = event => {
        const message = event?.data;
        if (!message || message.from === id) return;

        if (message.type === 'probe') {
            channel.postMessage({ type: 'occupied', from: id, to: message.from });
        } else if (message.type === 'occupied' && message.to === id) {
            decide(true);
        }
    };

    channel.postMessage({ type: 'probe', from: id });
    timer = setTimeout(() => decide(false), timeoutMs);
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
 * Starts the single-instance guard. Safe to call once at startup; browsers
 * without Web Locks or BroadcastChannel simply run without the warning.
 * @param {object} [options]
 * @param {LockManager} [options.locks] - Defaults to `navigator.locks`.
 * @param {typeof BroadcastChannel} [options.Channel] - Defaults to the global.
 * @param {() => void} [options.onDuplicate] - Defaults to the warning dialog.
 * @param {number} [options.probeTimeoutMs] - BroadcastChannel reply window.
 * @returns {'locks'|'channel'|'none'} The strategy in use.
 */
export function initializeSingleInstanceGuard({
    locks = globalThis.navigator?.locks,
    Channel = globalThis.BroadcastChannel,
    onDuplicate = showSingleInstanceWarning,
    probeTimeoutMs = PROBE_TIMEOUT_MS
} = {}) {
    if (locks && typeof locks.request === 'function') {
        guardWithLocks(locks, onDuplicate).catch(error => {
            logger.error('[SingleInstance] Guard failed:', error);
        });
        return 'locks';
    }

    if (typeof Channel === 'function') {
        guardWithChannel(Channel, onDuplicate, probeTimeoutMs);
        return 'channel';
    }

    logger.warn('[SingleInstance] Web Locks and BroadcastChannel are unavailable; skipping the guard.');
    return 'none';
}
