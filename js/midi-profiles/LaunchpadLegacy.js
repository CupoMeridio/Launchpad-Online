/**
 * LAUNCHPAD LEGACY PROFILE (LaunchpadLegacy.js)
 * 
 * Supports first-generation Novation Launchpad controllers:
 * - Launchpad Classic / Mk1
 * - Launchpad S
 * - Launchpad Mini (Mk1 and Mk2)
 * 
 * Uses standard note mapping: (y * 16) + x, CC 104-111 for top buttons,
 * and 2-bit per color (Red & Green) velocity byte format.
 */

import { DeviceProfile } from './DeviceProfile.js';
import { AUTOMAP_BUTTONS_Y, LEGACY_COLOR_FALLBACKS } from '../constants.js';

export class LaunchpadLegacy extends DeviceProfile {
    /**
     * @param {MIDIOutput|null} outputPort
     * @param {MIDIInput|null} inputPort
     * @param {string} [name]
     */
    constructor(outputPort, inputPort, name = 'Launchpad Legacy (Mk1/S/Mini)') {
        super(outputPort, inputPort, name, 'legacy', 'classic');

        // Bicolor palette: MIDI velocity per brightness level
        this.colorPalette = {
            'off': { full: 0, medium: 0, low: 0 },
            'red': { full: 3, medium: 2, low: 1 },
            'green': { full: 48, medium: 32, low: 16 },
            'amber': { full: 51, medium: 34, low: 17 },
            'yellow': { full: 50, medium: 33, low: 17 },
            'lime': { full: 49, medium: 33, low: 17 }, // Dimmer levels cannot differ from yellow
            'orange': { full: 35, medium: 19, low: 18 }
        };

        // Fallback substitutions for colors not physically available on bi-color LEDs
        this.colorFallbacks = { ...LEGACY_COLOR_FALLBACKS };
    }

    /**
     * Selects the X-Y layout (CC 0 = 1), the note numbering parseMessage() and
     * the LED messages use. The layout never changes afterwards.
     */
    async initialize() {
        await super.initialize();
        if (this.midiOut) {
            try {
                this.midiOut.send([0xB0, 0x00, 0x01]);
            } catch (_) {}
        }
    }


    /**
     * Parse incoming MIDI message:
     * - Status 0x90 (Note On) or 0x80 (Note Off)
     * - Status 0xB0 (Control Change for Automap buttons)
     * 
     * @param {Uint8Array|number[]} msg
     * @returns {{ x: number, y: number, pressed: boolean }|null}
     */
    parseMessage(msg) {
        const header = DeviceProfile.readStatusBytes(msg);
        if (!header) return null;

        const { status, data1, data2 } = header;

        // 0x90 = Note On, 0x80 = Note Off
        if (status === 0x90 || status === 0x80) {
            const pressed = (status === 0x90 && data2 > 0);
            const x = data1 % 16;
            const y = Math.floor(data1 / 16);

            // Grid pads (x: 0..7, y: 0..7) or Scene buttons (x: 8, y: 0..7)
            if (x <= 8 && y < 8) {
                return { x, y, pressed };
            }
        } else if (status === 0xB0) {
            // Top row: Automap / Mode buttons (CC 104 to 111)
            if (data1 >= 104 && data1 <= 111) {
                return { x: data1 - 104, y: AUTOMAP_BUTTONS_Y, pressed: data2 > 0 };
            }
        }

        return null;
    }

    /**
     * Builds MIDI bytes for Legacy Launchpad.
     * @param {number} x
     * @param {number} y
     * @param {number} colorCode
     * @returns {number[]}
     */
    buildColorMessage(x, y, colorCode) {
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 8) return null;
        if (y === AUTOMAP_BUTTONS_Y) {
            // Automap button (top row) -> CC 104 + x
            return x < 8 ? [0xB0, 104 + x, colorCode] : null;
        }
        if (y < 0 || y > 7) return null;
        // Grid pad or Scene button -> Note (y * 16) + x
        return [0x90, (y * 16) + x, colorCode];
    }

    /**
     * Brightness levels of a colour, replaced by the closest bicolor one
     * (amber when unknown) since these LEDs only mix red and green.
     * @param {string} colorName
     */
    resolveColorBase(colorName) {
        const resolvedName = this.colorPalette[colorName] ? colorName : (this.colorFallbacks[colorName] || 'amber');
        return this.colorPalette[resolvedName] || this.colorPalette['off'];
    }
}
