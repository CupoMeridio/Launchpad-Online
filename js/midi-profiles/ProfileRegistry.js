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

// What a port is for, when its name tells. Linux cuts port names at 31
// characters: the Mini Mk3 ends in "LPMiniMK3 DA" and "LPMiniMK3 MI" there.
// "Live" and "Standalone" are ports of the 2015 Pro, "DIN" of the Pro Mk3.
const OTHER_USE_PORT = /daw|\bda$|\blive\b|\bdin\b/i;
const STANDALONE_PORT = /standalone/i;

// Windows names tell the ports apart only by number: "LPX MIDI" is the first,
// "MIDIIN2 (LPX MIDI)" / "MIDIOUT2 (LPX MIDI)" the second. Some Linux systems
// number them at the end: "Launchpad X MIDI 2".
const PORT_NUMBER = /^midi(?:in|out)(\d+)|\bmidi (\d+)$/i;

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
 * number the manual of that model gives.
 * @template {{ name?: string|null }} T
 * @param {T[]} ports - Launchpad ports, at least one.
 * @returns {T}
 */
function selectProgrammerPort(ports) {
    const candidates = ports.filter(port => !OTHER_USE_PORT.test(port.name || ''));
    return candidates.find(port => STANDALONE_PORT.test(port.name || ''))
        ?? candidates.find(port => getPortNumber(port.name || '') === detectModel(port.name).programmerPort)
        ?? candidates[0]
        ?? ports[0];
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
