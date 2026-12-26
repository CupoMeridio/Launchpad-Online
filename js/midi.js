/**
 * MIDI MODULE (midi.js)
 *
 * This module handles interaction with physical MIDI controllers, specifically
 * the Novation Launchpad family, using native Web MIDI API and Device Profiles.
 * Supports Legacy Launchpads (Mk1/S/Mini) and modern RGB Launchpads (Mk2/Mk3/X/Pro)
 * without third-party dependencies.
 */

import { createDeviceProfile, findLaunchpadPorts } from './midi-profiles/ProfileRegistry.js';
import { detectModel } from './midi-profiles/modelDetection.js';
import { getTranslation } from './i18n.js';
import { showNotification } from './notifications.js';
import { setDeviceProfile } from './physicalInterface.js';
import {
    triggerPad,
    releasePad,
    changeSoundSet,
    pressTopRowButton,
    pressLeftColumnButton,
    claimSideButtonPress,
    syncPerformancePageButtons,
    syncTopRowButtons
} from './interaction.js';
import { onVisibilityChange } from './visibilityManager.js';
import { SCENE_BUTTONS_X, AUTOMAP_BUTTONS_Y, LEFT_BUTTONS_X, LAUNCHPAD_COLS, LAUNCHPAD_ROWS } from './constants.js';
import { setDetectedHardwareModel } from './launchpadView.js';
import { debug, logger } from './logger.js';

// Active DeviceProfile and MIDI Access instances
let activeProfile = null;
let midiAccessRef = null;

/**
 * Where the MIDI system is: no access (UNINITIALIZED), access but no Launchpad
 * (INITIALIZED), a Launchpad being set up (CONNECTING) or in use (CONNECTED).
 */
const MIDI_STATE = {
    UNINITIALIZED: 'UNINITIALIZED',
    INITIALIZED: 'INITIALIZED',
    CONNECTING: 'CONNECTING',
    CONNECTED: 'CONNECTED'
};

let midiState = MIDI_STATE.UNINITIALIZED;
let initializingPromise = null; // Guard for concurrent initMidi calls
let visibilityUnsubscribe = null; // Store visibility change unsubscribe function
let reinitTimer = null; // Pending visibility-triggered reinitialization timer

/** @param {string} newState - One of MIDI_STATE. */
function setMidiState(newState) {
    debug(`[MIDI] State transition: ${midiState} -> ${newState}`);
    midiState = newState;
}

/**
 * Updates the MIDI connection status indicator in the UI.
 * @param {boolean} isConnected - True if Launchpad is connected, false otherwise.
 */
function updateMidiStatus(isConnected) {
    let statusText = document.getElementById('midi-status-text');
    let statusDot = document.getElementById('midi-status-dot');

    if (!statusText || !statusDot) {
        logger.error('MIDI status elements not found in DOM.');
        return;
    }

    if (isConnected) {
        statusText.setAttribute('data-i18n', 'midi.status.connected');
        statusText.textContent = getTranslation('midi.status.connected');
        statusDot.classList.remove('disconnected');
        statusDot.classList.add('connected');
    } else {
        statusText.setAttribute('data-i18n', 'midi.status.disconnected');
        statusText.textContent = getTranslation('midi.status.disconnected');
        statusDot.classList.remove('connected');
        statusDot.classList.add('disconnected');
    }
}

/**
 * A button around the grid was pressed on the Launchpad: the pad source may
 * take it (e.g. painting a frame), otherwise it does its own function.
 * @param {number} x
 * @param {number} y
 */
function pressSideButton(x, y) {
    if (claimSideButtonPress(x, y)) return;
    if (x === LEFT_BUTTONS_X) {
        pressLeftColumnButton(y); // Pro MK3 only: the other models report no left column
    } else if (x === SCENE_BUTTONS_X) {
        changeSoundSet(y); // Scene buttons select the page
    } else if (y === AUTOMAP_BUTTONS_Y) {
        pressTopRowButton(x); // One fixed function per button (see topRowControls.js)
    }
}

/**
 * Sets up incoming MIDI message handler on the active DeviceProfile's input port.
 */
function setupLaunchpadEvents() {
    if (!activeProfile || !activeProfile.midiIn) return;

    activeProfile.midiIn.onmidimessage = (event) => {
        const parsed = activeProfile.parseMessage(event.data);
        if (!parsed) return;

        const { x, y, pressed } = parsed;
        if (x >= 0 && x < LAUNCHPAD_COLS && y >= 0 && y < LAUNCHPAD_ROWS) {
            // Main playable 8x8 grid pads
            const padIndex = y * LAUNCHPAD_COLS + x;
            if (pressed) triggerPad(padIndex);
            else releasePad(padIndex);
        } else if (pressed) {
            pressSideButton(x, y); // Their releases do nothing
        }
    };
}

/**
 * Resets active controller event handlers.
 */
function resetLaunchpadState() {
    if (activeProfile && activeProfile.midiIn) {
        activeProfile.midiIn.onmidimessage = null;
    }
}

/**
 * Looks for a Launchpad and connects to it. Does nothing without MIDI access,
 * or while a Launchpad is already connecting or connected.
 */
async function connectToLaunchpad() {
    if (midiState !== MIDI_STATE.INITIALIZED) {
        debug(`[MIDI] Connection skipped (state: ${midiState})`);
        return;
    }
    setMidiState(MIDI_STATE.CONNECTING);

    try {
        const { input, output, deviceName } = findLaunchpadPorts(
            midiAccessRef.inputs.values(),
            midiAccessRef.outputs.values()
        );

        if (!input || !output) {
            debug("[MIDI] No Launchpad found during scan.");
            setMidiState(MIDI_STATE.INITIALIZED);
            updateMidiStatus(false);
            return;
        }

        // Initialize active profile
        resetLaunchpadState();
        const profile = createDeviceProfile(deviceName, output, input);
        activeProfile = profile;
        await profile.initialize();
        if (activeProfile !== profile) return; // disposed meanwhile (page hidden, unplugged)

        // Connect physical interface system
        setDeviceProfile(activeProfile);
        setDetectedHardwareModel(profile.modelType);
        debug(`[MIDI] ${activeProfile.name} connected`);

        // Transition to CONNECTED state
        setMidiState(MIDI_STATE.CONNECTED);

        // Add visual connection indicator
        updateMidiStatus(true);
        showNotification(getTranslation('midi.status.connected'), 'success');

        // Set up pad event handlers
        setupLaunchpadEvents();

        // The connection cleared the LEDs: light them again. Only the lights: the
        // page stays as it is. A project still loading lights its page when it
        // commits; the Studio Creator lights its own page (deviceprofilechange).
        syncPerformancePageButtons();
        syncTopRowButtons();

    } catch (error) {
        logger.error("[MIDI] Connection error:", error);
        updateMidiStatus(false);
        if (midiState === MIDI_STATE.CONNECTING) setMidiState(MIDI_STATE.INITIALIZED);
    }
}

/**
 * Initializes the MIDI system and sets up hot-plugging.
 * This is the module entry point, called by `app.js`.
 */
export async function initMidi() {
    // Return existing promise if initialization is already in progress
    if (initializingPromise) {
        debug("[MIDI] MIDI system already initializing, returning existing promise.");
        return initializingPromise;
    }

    // Prevent re-initialization if already done
    if (midiState !== MIDI_STATE.UNINITIALIZED) {
        debug(`[MIDI] MIDI already initialized (state: ${midiState})`);
        return;
    }

    initializingPromise = (async () => {
        debug("[MIDI] Initializing MIDI system...");
        try {
            // Request MIDI access with SysEx capability for RGB Programmer Mode
            try {
                midiAccessRef = await navigator.requestMIDIAccess({ sysex: true });
                debug("[MIDI] Web MIDI API access granted (SysEx enabled).");
            } catch (_) {
                midiAccessRef = await navigator.requestMIDIAccess({ sysex: false });
                debug("[MIDI] Web MIDI API access granted (standard mode).");
            }

            // Transition to INITIALIZED state
            setMidiState(MIDI_STATE.INITIALIZED);

            // Set up the handler for device state changes (hot-plugging)
            midiAccessRef.onstatechange = (event) => {
                if (event.port.type !== 'input') return;

                debug(`[MIDI] Port state change: ${event.port.name}, ${event.port.state}`);

                const modelInfo = detectModel(event.port.name);

                if (event.port.state === 'disconnected' && modelInfo.isLaunchpad) {
                    debug("[MIDI] Launchpad disconnected via onstatechange.");
                    updateMidiStatus(false);
                    showNotification(getTranslation('midi.status.disconnected'), 'error');
                    disposeMidi({ releaseAccess: false });
                } else if (event.port.state === 'connected' && modelInfo.isLaunchpad) {
                    debug(`[MIDI] Launchpad plugged in: ${event.port.name}`);
                    connectToLaunchpad();
                }
            };

            // Perform an initial scan for the Launchpad
            await connectToLaunchpad();

            // Clean up previous visibility callback before registering a new one
            if (visibilityUnsubscribe) {
                visibilityUnsubscribe();
            }

            // Handle visibility change (e.g. browser minimized/restored)
            visibilityUnsubscribe = onVisibilityChange((isVisible) => {
                if (!isVisible) {
                    debug("[MIDI] Page hidden, fully disposing MIDI system...");
                    if (reinitTimer !== null) {
                        clearTimeout(reinitTimer);
                        reinitTimer = null;
                    }
                    disposeMidi({ releaseAccess: true });
                    return;
                }

                debug("[MIDI] Page visible, reinitializing MIDI system...");
                if (midiState === MIDI_STATE.UNINITIALIZED) {
                    reinitTimer = setTimeout(() => {
                        reinitTimer = null;
                        if (document.visibilityState !== 'visible') return;
                        debug("[MIDI] Attempting full MIDI reinitialization...");
                        initMidi().catch(error => logger.error("[MIDI] Reinitialization error:", error));
                    }, 500);
                }
            });

        } catch (error) {
            logger.error("[MIDI] Web MIDI API not supported or access denied.", error);
            updateMidiStatus(false);
            showNotification(getTranslation('midi.notSupported'), 'error');
            throw error;
        } finally {
            initializingPromise = null;
        }
    })();

    return initializingPromise;
}

/**
 * Disconnects the Launchpad, keeping the Web MIDI access for hot-plugging or,
 * with `releaseAccess`, releasing it too (page hidden or closed).
 * Everything is detached at once, so a connection still in progress sees it
 * was abandoned; only the device's own reset is awaited.
 * @param {Object} options
 * @param {boolean} [options.releaseAccess=false]
 */
async function disposeMidi({ releaseAccess = false } = {}) {
    if (midiState === MIDI_STATE.UNINITIALIZED) {
        debug('[MIDI] Already disposed');
        return;
    }
    debug('[MIDI] Disposing MIDI system...');

    const profile = activeProfile;
    resetLaunchpadState();
    activeProfile = null;
    if (releaseAccess && midiAccessRef) {
        midiAccessRef.onstatechange = null;
        midiAccessRef = null;
    }
    setMidiState(releaseAccess ? MIDI_STATE.UNINITIALIZED : MIDI_STATE.INITIALIZED);
    if (!profile) return;

    setDeviceProfile(null);
    setDetectedHardwareModel(null);
    updateMidiStatus(false);
    try {
        await profile.dispose();
    } catch (error) {
        logger.error('[MIDI] Error during disposal:', error);
    }
}

/**
 * Cleanup on page unload
 */
if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        disposeMidi({ releaseAccess: true });
    });
}
