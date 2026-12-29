/**
 * LAUNCHPAD RGB PROFILE (LaunchpadRGB.js)
 * 
 * Supports modern Novation Launchpad RGB controllers:
 * - Launchpad Mk2
 * - Launchpad Mini Mk3
 * - Launchpad X
 * - Launchpad Pro (Mk1 / Mk2 / Mk3)
 * 
 * Features:
 * - 127-color Novation velocity palette (full RGB spectrum)
 * - Programmer Mode switching via SysEx
 * - Decimal coordinate layout ((8 - y) * 10 + x + 1)
 */

import { DeviceProfile } from './DeviceProfile.js';
import { AUTOMAP_BUTTONS_Y, BOTTOM_BUTTONS_Y, LEFT_BUTTONS_X, SCENE_BUTTONS_X } from '../constants.js';
import { debug, logger } from '../logger.js';

export class LaunchpadRGB extends DeviceProfile {
    /**
     * @param {MIDIOutput|null} outputPort
     * @param {MIDIInput|null} inputPort
     * @param {string} name
     * @param {import('./modelDetection.js').LaunchpadModel} model - Detected from the port name.
     */
    constructor(outputPort, inputPort, name, model) {
        super(outputPort, inputPort, name, 'rgb', model.modelType);
        this.productId = model.productId;
        this.isPro = model.isPro;
        this.isMk3 = model.isMk3;
        // Top-row (Automap) buttons: CC 91-98 on Pro, Mini Mk3 and X, 104-111 on Mk2.
        this.topRowFirstCc = this.isPro || this.isMk3 ? 91 : 104;
        // Scene buttons light with the message they send: notes on the Mk2, CCs on
        // the others (the 2015 Pro needs CCs, the Mk3 models accept both).
        this.sceneStatus = this.isPro || this.isMk3 ? 0xB0 : 0x90;

        // Novation standard 127-color RGB velocity palette
        this.colorPalette = {
            'off': { full: 0, medium: 0, low: 0 },
            'red': { full: 5, medium: 6, low: 7 },
            'green': { full: 21, medium: 22, low: 23 },
            'amber': { full: 96, medium: 99, low: 100 },
            'yellow': { full: 13, medium: 14, low: 15 },
            'lime': { full: 17, medium: 18, low: 19 },
            'orange': { full: 9, medium: 10, low: 11 },
            'turquoise': { full: 33, medium: 34, low: 35 },
            'cyan': { full: 37, medium: 38, low: 39 },
            'sky': { full: 41, medium: 42, low: 43 },
            'blue': { full: 45, medium: 46, low: 47 },
            'purple': { full: 49, medium: 50, low: 51 },
            'magenta': { full: 53, medium: 54, low: 55 },
            'pink': { full: 57, medium: 58, low: 59 },
            'white': { full: 3, medium: 2, low: 1 }
        };
    }

    /**
     * Switch device into Programmer/Custom Mode and clear pads.
     */
    async initialize() {
        debug(`[MIDI Profile] Initializing ${this.name}...`);
        if (this.midiOut) {
            try {
                if (this.isMk3 && this.productId) {
                    // Mk3 Programmer Mode SysEx: [F0, 00, 20, 29, 02, PID, 0E, 01, F7]
                    this.midiOut.send([0xF0, 0x00, 0x20, 0x29, 0x02, this.productId, 0x0E, 0x01, 0xF7]);
                } else if (this.isPro && !this.isMk3) {
                    // Launchpad Pro 2015: Programmer Mode via command 0x2C 0x03
                    this.midiOut.send([0xF0, 0x00, 0x20, 0x29, 0x02, 0x10, 0x2C, 0x03, 0xF7]);
                } else if (!this.isMk3 && !this.isPro && this.productId === 0x18) {
                    // Launchpad Mk2: Explicitly ensure Session layout (0x00: notes 11-88, 19-89, CC 104-111)
                    this.midiOut.send([0xF0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x22, 0x00, 0xF7]);
                }
            } catch (err) {
                logger.warn(`[MIDI Profile] SysEx initialization failed for ${this.name}:`, err);
            }
        }
        this.clear();
    }

    /**
     * Restore device to standard Live/DAW mode.
     */
    async dispose() {
        this.clear();
        if (this.midiOut) {
            try {
                if (this.isMk3 && this.productId) {
                    // Return to Live/DAW layout (00)
                    this.midiOut.send([0xF0, 0x00, 0x20, 0x29, 0x02, this.productId, 0x0E, 0x00, 0xF7]);
                } else if (this.isPro && !this.isMk3) {
                    // Launchpad Pro 2015: return to Live/Session mode (0x00)
                    this.midiOut.send([0xF0, 0x00, 0x20, 0x29, 0x02, 0x10, 0x2C, 0x00, 0xF7]);
                }
            } catch (_) {}
        }
    }

    /**
     * Reset LEDs on the device by clearing all pads and CC buttons with velocity 0.
     */
    clear() {
        if (!this.midiOut) return;
        try {
            const batch = [];
            // Clear 8x8 grid pads (notes 11-88) and 8 scene buttons (19-89)
            for (let row = 1; row <= 8; row++) {
                for (let col = 1; col <= 8; col++) {
                    batch.push(0x90, row * 10 + col, 0x00);
                }
                batch.push(this.sceneStatus, row * 10 + 9, 0x00);
            }
            // Clear the top-row CCs
            for (let cc = this.topRowFirstCc; cc <= this.topRowFirstCc + 7; cc++) {
                batch.push(0xB0, cc, 0x00);
            }
            // Pro: left column, CC 80 (top) to 10 (bottom), and bottom row, CC 1-8
            if (this.isPro) {
                for (let cc = 10; cc <= 80; cc += 10) batch.push(0xB0, cc, 0x00);
                for (let cc = 1; cc <= 8; cc++) batch.push(0xB0, cc, 0x00);
            }
            this.midiOut.send(new Uint8Array(batch));
        } catch (_) {}
    }

    /**
     * Parses incoming MIDI message:
     * - Note On / Off in Programmer Mode (notes 11-88 grid, 19-89 scene)
     * - CC 19-89 for the scene buttons of the Mini Mk3, X and Pro
     * - CC 91-98 (Pro, Mini Mk3, X) or CC 104-111 (Mk2) for top Automap buttons
     *
     * @param {Uint8Array|number[]} msg
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseMessage(msg) {
        const header = DeviceProfile.readStatusBytes(msg);
        if (!header) return null;

        const { status, data1, data2 } = header;
        if (status === 0x90 || status === 0x80) {
            return this.parseNote(data1, status === 0x90 && data2 > 0);
        }
        if (status === 0xB0) {
            return this.parseLeftColumnControl(data1, data2 > 0)
                ?? this.parseTopRowControl(data1, data2 > 0)
                ?? this.parseSceneControl(data1, data2 > 0);
        }
        return null;
    }

    /**
     * Scene buttons sent as CCs. The Mini Mk3, X and Pro report the right column
     * as CC 89 (top) to 19 (bottom), not as notes; the numbers are the same, so
     * the position is read the same way.
     * @param {number} cc
     * @param {boolean} pressed
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseSceneControl(cc, pressed) {
        return cc % 10 === 9 ? this.parseNote(cc, pressed) : null;
    }

    /**
     * Programmer Mode notes are "row column" in decimal: row 1 (bottom) to 8
     * (top), column 1-8 for the grid and 9 for the scene buttons.
     * @param {number} note
     * @param {boolean} pressed
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseNote(note, pressed) {
        const row = Math.floor(note / 10);
        const col = note % 10;
        if (row < 1 || row > 8 || col < 1 || col > 9) return null;
        // y: 0 is the top row; x: 0-7 grid, 8 scene buttons.
        return { x: col - 1, y: 8 - row, pressed };
    }

    /**
     * Top-row (Automap) buttons, from `topRowFirstCc`.
     * @param {number} cc
     * @param {boolean} pressed
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseTopRowControl(cc, pressed) {
        const x = cc - this.topRowFirstCc;
        return x >= 0 && x < 8 ? { x, y: AUTOMAP_BUTTONS_Y, pressed } : null;
    }

    /**
     * Builds MIDI bytes for RGB Launchpad. In Programmer mode each LED is
     * numbered "row column" in decimal over a 10x10 layout, 0 at the bottom
     * left: (8 - y) * 10 + (x + 1). Grid pads take notes, the other buttons CCs,
     * except on the Mk2: its scene buttons take notes (see sceneStatus) and its
     * top row keeps CC 104-111 (see topRowFirstCc).
     * @param {number} x
     * @param {number} y
     * @param {number} colorCode
     * @returns {number[]|null} Null for a position this model has no LED at.
     */
    buildColorMessage(x, y, colorCode) {
        if (!this.hasLedAt(x, y)) return null;
        if (y === AUTOMAP_BUTTONS_Y) return [0xB0, this.topRowFirstCc + x, colorCode];
        const led = (8 - y) * 10 + (x + 1);
        if (x === SCENE_BUTTONS_X) return [this.sceneStatus, led, colorCode];
        const isGridPad = x >= 0 && y <= 7;
        return [isGridPad ? 0x90 : 0xB0, led, colorCode];
    }

    /**
     * Whether this model has an LED at a position: the grid, the scene column
     * and the top row on every model, plus the left column and the bottom row
     * on the Pro models. Corners excluded.
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    hasLedAt(x, y) {
        if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
        const inRow = x >= 0 && x <= 7;
        const inColumn = y >= 0 && y <= 7;
        if (inColumn && x >= 0 && x <= 8) return true;           // grid and scene column
        if (inRow && y === AUTOMAP_BUTTONS_Y) return true;      // top row
        if (!this.isPro) return false;
        return (inColumn && x === LEFT_BUTTONS_X) || (inRow && y === BOTTOM_BUTTONS_Y);
    }

    /**
     * Pro MK3 left column: CC 80 (top, Up arrow) to 10 (bottom); no such buttons elsewhere.
     * @param {number} cc
     * @param {boolean} pressed
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseLeftColumnControl(cc, pressed) {
        if (!this.hasLeftColumn() || cc < 10 || cc > 80 || cc % 10 !== 0) return null;
        return { x: LEFT_BUTTONS_X, y: 8 - cc / 10, pressed };
    }

    /**
     * Only the Launchpad Pro MK3 reads its left column (Up, Down, Clear...) as
     * buttons: its first two are the Up / Down arrows (see topRowControls.js).
     * @returns {boolean}
     */
    hasLeftColumn() {
        return !!(this.isPro && this.isMk3);
    }

    /**
     * Brightness levels of a colour (white when unknown).
     * @param {string} colorName
     */
    resolveColorBase(colorName) {
        return this.colorPalette[colorName] || this.colorPalette['white'];
    }
}
