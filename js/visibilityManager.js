/**
 * VISIBILITY MANAGER (visibilityManager.js)
 *
 * Centralized management of page visibility state.
 * Provides a single source of truth for visibility changes
 * and allows multiple subsystems to subscribe to visibility events.
 */

import { debug, logger } from './logger.js';

const listeners = new Set();
let visibilityListenerAdded = false;

function handleVisibilityChange() {
    const isVisible = document.visibilityState === 'visible';

    for (const callback of listeners) {
        try {
            callback(isVisible);
        } catch (e) {
            logger.error('[VisibilityManager] Listener error:', e);
        }
    }
}

export function initVisibilityManager() {
    if (visibilityListenerAdded) return;
    visibilityListenerAdded = true;

    document.addEventListener('visibilitychange', handleVisibilityChange);
    debug('[VisibilityManager] Initialized');
}

export function onVisibilityChange(callback) {
    if (typeof callback !== 'function') return;

    listeners.add(callback);
    return () => listeners.delete(callback);
}
