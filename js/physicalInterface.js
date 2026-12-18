/**
 * PHYSICAL INTERFACE MODULE (physicalInterface.js)
 * 
 * Handles all communication with the physical Launchpad device via active DeviceProfile.
 * Batches LED updates (sent by flushPhysicalColors) and looks up colours in the
 * palettes of Legacy and RGB hardware.
 */

import { debug, logger } from './logger.js';

let activeProfile = null;
const colorCache = new Map();
const pendingUpdates = new Map(); // Key: (status << 8) | key, Value: number[] msg

/**
 * Sets the active device profile.
 * @param {import('./midi-profiles/DeviceProfile.js').DeviceProfile|null} profile
 */
export function setDeviceProfile(profile) {
    debug("[PHYSICAL] Device profile set:", profile ? profile.name : "null");
    activeProfile = profile;
    colorCache.clear();
    pendingUpdates.clear();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('deviceprofilechange', { detail: { profile } }));
    }
}

/**
 * Returns the active physical Launchpad profile or null if not connected.
 * @returns {import('./midi-profiles/DeviceProfile.js').DeviceProfile|null}
 */
export function getActiveDeviceProfile() {
    return activeProfile;
}

/**
 * Queues a colour for one LED; flushPhysicalColors() sends the queue. A newer
 * colour for the same LED replaces the queued one.
 * @param {number|null} velocity - MIDI velocity from getLpColor (null: nothing to send).
 * @param {number[]} p - [x, y] coordinates.
 */
export function setPhysicalColor(velocity, p) {
    if (!activeProfile || typeof velocity !== 'number') return;

    const msg = activeProfile.buildColorMessage(p[0], p[1], velocity);
    if (!msg || !activeProfile.midiOut) return;

    pendingUpdates.set((msg[0] << 8) | msg[1], msg);
}

/**
 * Sends all buffered MIDI updates to the device in a single batch.
 * Should be called at the end of an animation frame or interaction cycle.
 */
export function flushPhysicalColors() {
    if (activeProfile && activeProfile.midiOut && pendingUpdates.size > 0) {
        const batch = [];
        pendingUpdates.forEach(msg => {
            batch.push(msg[0], msg[1], msg[2]);
        });

        try {
            activeProfile.midiOut.send(new Uint8Array(batch));
        } catch (e) {
            logger.warn("[PHYSICAL] Failed to send MIDI batch:", e);
        }

        pendingUpdates.clear();
    }
}

/**
 * The MIDI velocity of a colour on the connected Launchpad.
 * @param {string} colorName - e.g. 'red', 'green', 'amber', 'yellow', 'orange', 'blue', etc.
 * @param {string} [level] - 'full' (default), 'medium', 'low'.
 * @returns {number|null} Null when no Launchpad is connected.
 */
export function getLpColor(colorName, level = null) {
    if (!activeProfile) return null;

    const cacheKey = `${colorName}_${level || 'default'}`;
    if (colorCache.has(cacheKey)) {
        return colorCache.get(cacheKey);
    }

    const color = activeProfile.getColor(colorName, level);
    if (color === null) return null;

    colorCache.set(cacheKey, color);
    return color;
}