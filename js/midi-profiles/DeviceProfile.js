/**
 * DEVICE PROFILE BASE CLASS (DeviceProfile.js)
 * 
 * Abstract base class for all grid-based MIDI controllers.
 * Subclasses implement model-specific MIDI mapping (note vs CC),
 * color palette representations, and initialization routines (such as SysEx).
 */

import { debug } from '../logger.js';

export class DeviceProfile {
    /**
     * @param {MIDIOutput|null} outputPort - The Web MIDI output port.
     * @param {MIDIInput|null} inputPort - The Web MIDI input port.
     * @param {string} name - Human-readable device profile name.
     * @param {'legacy'|'rgb'} type - Controller color capability type.
     * @param {'classic'|'mk3'|'pro'|'pro-mk3'} modelType - Button layout, shown by the virtual Launchpad.
     */
    constructor(outputPort, inputPort, name, type, modelType) {
        this.midiOut = outputPort;
        this.midiIn = inputPort;
        this.name = name;
        this.type = type;
        this.modelType = modelType;
    }

    /**
     * Initializes the controller (e.g. handshake, entering programmer/custom mode).
     * @returns {Promise<void>}
     */
    async initialize() {
        debug(`[MIDI Profile] Initializing ${this.name}...`);
        this.clear();
    }

    /**
     * Restores default state before disconnecting (e.g. exiting programmer mode).
     * @returns {Promise<void>}
     */
    async dispose() {
        this.clear();
    }

    /**
     * Clears all lights / resets LEDs on the device.
     */
    clear() {
        if (!this.midiOut) return;
        try {
            this.midiOut.send([0xB0, 0x00, 0x00]);
        } catch (_) {}
    }

    /**
     * Parses an incoming raw MIDI message into normalized Launchpad coordinates.
     * Normalized coordinates (see the button constants in constants.js):
     * - Main grid: x: 0..7 (columns left-to-right), y: 0..7 (rows top-to-bottom)
     * - Scene/Page buttons: x: 8, y: 0..7
     * - Automap/Mode buttons: x: 0..7, y: -1
     * 
     * @param {Uint8Array|number[]} msg - Raw MIDI message [status, data1, data2].
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseMessage(_msg) {
        return null;
    }

    /**
     * Validates a raw MIDI message and extracts its nibble status plus data bytes.
     * Shared by concrete profile parsers to avoid duplicating the boundary check.
     * @param {Uint8Array|number[]} msg
     * @returns {{ status: number, data1: number, data2: number }|null}
     */
    static readStatusBytes(msg) {
        if (!msg || msg.length < 3) return null;
        return { status: msg[0] & 0xF0, data1: msg[1], data2: msg[2] };
    }

    /**
     * Builds raw MIDI message bytes to set an LED at (x, y) with colorCode.
     * @param {number} x - Horizontal coordinate (0..8).
     * @param {number} y - Vertical coordinate (0..8).
     * @param {number} colorCode - MIDI velocity / color index.
     * @returns {number[]|null} Array of 3 bytes [status, noteOrCC, velocity] or null.
     */
    buildColorMessage(_x, _y, _colorCode) {
        return null;
    }

    /**
     * The MIDI velocity of each brightness level of a colour, from the palette.
     * @param {string} colorName
     * @returns {{full: number, medium: number, low: number}|null}
     */
    resolveColorBase(colorName) {
        return this.colorPalette?.[colorName] || null;
    }

    /**
     * The MIDI velocity that shows a colour at a brightness level on this model.
     * @param {string} colorName - e.g. 'red', 'green', 'amber', 'yellow', 'orange', 'blue', etc.
     * @param {'full'|'medium'|'low'|null} [level] - Full brightness when omitted.
     * @returns {number|null}
     */
    getColor(colorName, level = null) {
        const levels = this.resolveColorBase(colorName);
        if (!levels) return null;
        return levels[level] ?? levels.full;
    }
}
