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

/**
 * Finds and pairs the best input and output ports for a Launchpad.
 * On modern devices (Mk3 / X / Pro), filters out DAW control ports and prefers MIDI ports.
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

    // Prefer ports that are NOT dedicated DAW ports (e.g. prefer "MIDI" or "LPMiniMK3 MIDI" over "DAW")
    const selectBestPort = (ports) => {
        if (ports.length === 1) return ports[0];
        const nonDaw = ports.filter(p => !((p.name || '').toLowerCase().includes('daw')));
        if (nonDaw.length > 0) {
            // If there's an explicit "midi" or "custom" port, prefer it
            const midiExplicit = nonDaw.find(p => (p.name || '').toLowerCase().includes('midi'));
            return midiExplicit || nonDaw[0];
        }
        return ports[0];
    };

    const chosenInput = selectBestPort(launchpadInputs);
    const chosenOutput = selectBestPort(launchpadOutputs);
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
