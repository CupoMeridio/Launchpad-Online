/**
 * PROFILE REGISTRY (ProfileRegistry.js)
 *
 * Detects connected Launchpad models, selects the right MIDI ports
 * (filtering out virtual DAW ports), and instantiates the appropriate DeviceProfile.
 */

import { LaunchpadLegacy } from './LaunchpadLegacy.js';
import { LaunchpadRGB } from './LaunchpadRGB.js';
import { detectModel } from './modelDetection.js';
import { debug } from '../logger.js';

// Words that tell a port is not for Programmer mode, or that it is. "Live" and
// "Standalone" are ports of the 2015 Pro, "DIN" of the Pro Mk3.
const OTHER_USES = ['daw', 'live', 'din'];
const PROGRAMMER_USE = 'standalone';

// Windows names tell the ports apart only by number: "LPX MIDI" is the first,
// "MIDIIN2 (LPX MIDI)" / "MIDIOUT2 (LPX MIDI)" the second. Some Linux systems
// number them at the end: "Launchpad X MIDI 2".
const PORT_NUMBER = /^midi(?:in|out)(\d+)|\bmidi (\d+)$/i;

/**
 * Whether a port name contains a word, even cut short at the end of the name:
 * Linux keeps 31 characters, so "LPMiniMK3 DAW" ends in "LPMiniMK3 DA" there.
 * @param {string} name
 * @param {string} word - Lower case.
 * @returns {boolean}
 */
function hasWord(name, word) {
    const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    return words.includes(word) || (words.length > 0 && word.startsWith(words.at(-1)));
}

/**
 * The number of a port on its device, from 1.
 * @param {string} name
 * @returns {number}
 */
function getPortNumber(name) {
    const match = PORT_NUMBER.exec(name);
    return match ? Number(match[1] ?? match[2]) : 1;
}

/**
 * The port to use in Programmer mode: by the use its name tells, else by the
 * number the manual of that model gives. When the names tell nothing, the
 * number is taken as the position in the list: Chrome on Linux lists the ports
 * of a device in order, but the Web MIDI API does not promise it.
 * @template {{ name: string }} T
 * @param {T[]} ports - Launchpad ports (recognized by name), at least one.
 * @returns {T}
 */
function selectProgrammerPort(ports) {
    const candidates = ports.filter(port => !OTHER_USES.some(use => hasWord(port.name, use)));
    const chosen = candidates.find(port => hasWord(port.name, PROGRAMMER_USE))
        ?? candidates.find(port => getPortNumber(port.name) === detectModel(port.name).programmerPort);
    if (chosen) return chosen;

    const namesTellNothing = candidates.length === 0 || candidates.length === ports.length;
    return namesTellNothing
        ? ports[detectModel(ports[0].name).programmerPort - 1] ?? ports[0]
        : candidates[0];
}

/**
 * Finds and pairs the best input and output ports for a Launchpad.
 * Models with more than one port get the one for Programmer mode.
 * 
 * @param {IterableIterator<MIDIInput>} inputs
 * @param {IterableIterator<MIDIOutput>} outputs
 * @returns {{ input: MIDIInput|null, output: MIDIOutput|null, deviceName: string }}
 */
export function findLaunchpadPorts(inputs, outputs) {
    const inputList = Array.from(inputs || []);
    const outputList = Array.from(outputs || []);

    const launchpadInputs = inputList.filter(port => detectModel(port.name).isLaunchpad);
    const launchpadOutputs = outputList.filter(port => detectModel(port.name).isLaunchpad);

    if (launchpadInputs.length === 0 || launchpadOutputs.length === 0) {
        return { input: null, output: null, deviceName: '' };
    }

    const chosenInput = selectProgrammerPort(launchpadInputs);
    const chosenOutput = selectProgrammerPort(launchpadOutputs);
    const deviceName = chosenInput.name || chosenOutput.name || 'Launchpad';

    return { input: chosenInput, output: chosenOutput, deviceName };
}

/**
 * The device profile for a Launchpad, chosen from its port name. The profile
 * also tells which button layout the virtual Launchpad shows (`modelType`).
 * @param {string} portName
 * @param {MIDIOutput|null} [outputPort]
 * @param {MIDIInput|null} [inputPort]
 * @returns {import('./DeviceProfile.js').DeviceProfile}
 */
export function createDeviceProfile(portName, outputPort = null, inputPort = null) {
    const model = detectModel(portName);
    debug(`[MIDI Profile] Resolving profile for device: "${portName}" -> family: ${model.family}, model: ${model.modelType}`);
    return model.family === 'rgb'
        ? new LaunchpadRGB(outputPort, inputPort, portName, model)
        : new LaunchpadLegacy(outputPort, inputPort, portName);
}
