import assert from 'node:assert/strict';
import test from 'node:test';

import { DeviceProfile } from '../js/midi-profiles/DeviceProfile.js';
import { LaunchpadLegacy } from '../js/midi-profiles/LaunchpadLegacy.js';
import { LaunchpadRGB } from '../js/midi-profiles/LaunchpadRGB.js';
import { createDeviceProfile, findLaunchpadPorts } from '../js/midi-profiles/ProfileRegistry.js';
import { setDeviceProfile, setPhysicalColor, flushPhysicalColors, getLpColor } from '../js/physicalInterface.js';

test('ProfileRegistry correctly pairs ports and filters out DAW ports', () => {
    const inputs = [
        { name: 'Launchpad Mini MK3 DAW', type: 'input' },
        { name: 'Launchpad Mini MK3 LPMiniMK3 MIDI', type: 'input' },
        { name: 'Other Synth', type: 'input' }
    ];
    const outputs = [
        { name: 'Launchpad Mini MK3 DAW', type: 'output' },
        { name: 'Launchpad Mini MK3 LPMiniMK3 MIDI', type: 'output' },
        { name: 'Other Synth', type: 'output' }
    ];

    const result = findLaunchpadPorts(inputs.values(), outputs.values());
    assert.ok(result.input);
    assert.ok(result.output);
    assert.equal(result.input.name, 'Launchpad Mini MK3 LPMiniMK3 MIDI');
    assert.equal(result.output.name, 'Launchpad Mini MK3 LPMiniMK3 MIDI');

    // Linux cuts the names at 31 characters; the DAW port comes first
    const linuxPorts = [{ name: 'Launchpad Mini MK3 LPMiniMK3 DA' }, { name: 'Launchpad Mini MK3 LPMiniMK3 MI' }];
    const linuxResult = findLaunchpadPorts(linuxPorts, linuxPorts);
    assert.equal(linuxResult.input, linuxPorts[1]);
    assert.equal(linuxResult.output, linuxPorts[1]);
    assert.equal(createDeviceProfile(linuxResult.deviceName).productId, 0x0D, 'still a Mini Mk3');

    // When no Launchpad is connected
    const emptyResult = findLaunchpadPorts([].values(), [].values());
    assert.equal(emptyResult.input, null);
    assert.equal(emptyResult.output, null);
});

test('findLaunchpadPorts picks the Programmer mode port of every model, on every system', () => {
    // [system and model, port names in order, index of the right one]
    const cases = [
        ['Windows, Mini Mk3', ['LPMiniMK3 MIDI', 'MIDI#2 (LPMiniMK3 MIDI)'], 1],
        ['Windows, X', ['LPX MIDI', 'MIDI#2 (LPX MIDI)'], 1],
        ['Windows, Pro 2015', ['Launchpad Pro', 'MIDI#2 (Launchpad Pro)', 'MIDI#3 (Launchpad Pro)'], 1],
        ['Windows, Pro Mk3', ['LPProMK3 MIDI', 'MIDI#2 (LPProMK3 MIDI)', 'MIDI#3 (LPProMK3 MIDI)'], 0],
        ['Windows, Mk2', ['Launchpad MK2'], 0],
        ['Windows, Mini', ['Launchpad Mini'], 0],
        ['macOS, X', ['Launchpad X LPX DAW #', 'Launchpad X LPX MIDI #'], 1],
        ['macOS, Pro 2015', ['Launchpad Pro Live Port', 'Launchpad Pro Standalone Port', 'Launchpad Pro MIDI Port'], 1],
        ['macOS, Pro Mk3', ['Launchpad Pro MK3 LPProMK3 MIDI', 'Launchpad Pro MK3 LPProMK3 DIN', 'Launchpad Pro MK3 LPProMK3 DAW'], 0],
        ['Linux with numbers, X', ['Launchpad X MIDI 1', 'Launchpad X MIDI 2'], 1]
    ];
    for (const [label, names, right] of cases) {
        const inputs = names.map(name => ({ name: name.replace('#', 'IN') }));
        const outputs = names.map(name => ({ name: name.replace('#', 'OUT') }));
        // The browser does not promise an order
        for (const order of [ports => ports, ports => ports.toReversed()]) {
            const { input, output } = findLaunchpadPorts(order(inputs), order(outputs));
            assert.equal(input, inputs[right], `${label}: input`);
            assert.equal(output, outputs[right], `${label}: output`);
        }
    }
    // Only a DAW port: better than none
    const daw = [{ name: 'Launchpad X LPX DAW' }];
    assert.equal(findLaunchpadPorts(daw, daw).input, daw[0]);
});

test('findLaunchpadPorts picks the right port when the system cuts the names short', () => {
    // [full port names in order, index of the right one, shortest cut that still tells them apart]
    const cases = [
        [['Launchpad Mini MK3 LPMiniMK3 DAW', 'Launchpad Mini MK3 LPMiniMK3 MIDI'], 1, 30],
        [['Launchpad X LPX DAW', 'Launchpad X LPX MIDI'], 1, 17],
        [['Launchpad Pro MK3 LPProMK3 MIDI', 'Launchpad Pro MK3 LPProMK3 DIN', 'Launchpad Pro MK3 LPProMK3 DAW'], 0, 28],
        [['Launchpad Pro Live Port', 'Launchpad Pro Standalone Port', 'Launchpad Pro MIDI Port'], 1, 15]
    ];
    for (const [names, right, shortest] of cases) {
        for (let length = 33; length >= 18 || length >= shortest; length--) {
            const ports = names.map(name => ({ name: name.slice(0, length).trim() }));
            assert.equal(findLaunchpadPorts(ports, ports).input, ports[right], `${names[right]} cut at ${length}`);
            // With names all alike only the order is left
            if (length < shortest) continue;
            assert.equal(findLaunchpadPorts(ports.toReversed(), ports).input, ports[right], `${names[right]} cut at ${length}, reversed`);
        }
    }
});

test('ProfileRegistry resolves Legacy vs RGB profile based on device name', () => {
    const legacyDevice = createDeviceProfile('Launchpad S', null, null);
    assert.ok(legacyDevice instanceof LaunchpadLegacy);
    assert.equal(legacyDevice.type, 'legacy');

    const legacyMini = createDeviceProfile('Launchpad Mini', null, null);
    assert.ok(legacyMini instanceof LaunchpadLegacy);

    const miniMk2Device = createDeviceProfile('Launchpad Mini MK2', null, null);
    assert.ok(miniMk2Device instanceof LaunchpadLegacy, 'Mini Mk2 must resolve to Legacy bicolor profile');

    const mk2Device = createDeviceProfile('Launchpad MK2', null, null);
    assert.ok(mk2Device instanceof LaunchpadRGB);
    assert.equal(mk2Device.type, 'rgb');
    assert.equal(mk2Device.productId, 0x18);

    const mk3Device = createDeviceProfile('Launchpad Mini MK3 MIDI', null, null);
    assert.ok(mk3Device instanceof LaunchpadRGB);
    assert.equal(mk3Device.productId, 0x0D);

    const xDevice = createDeviceProfile('Launchpad X LPX MIDI', null, null);
    assert.ok(xDevice instanceof LaunchpadRGB);
    assert.equal(xDevice.productId, 0x0C);

    const plainXDevice = createDeviceProfile('Launchpad X', null, null);
    assert.ok(plainXDevice instanceof LaunchpadRGB, 'Launchpad X without LPX in string must resolve to RGB profile');
    assert.equal(plainXDevice.productId, 0x0C);

    const proDevice = createDeviceProfile('Launchpad Pro MK3', null, null);
    assert.ok(proDevice instanceof LaunchpadRGB);
    assert.equal(proDevice.isPro, true);

    // Button layout of each model
    assert.equal(createDeviceProfile('Launchpad S').modelType, 'classic');
    assert.equal(createDeviceProfile('Launchpad Mini').modelType, 'classic');
    assert.equal(createDeviceProfile('Launchpad Mini MK2').modelType, 'classic');
    assert.equal(createDeviceProfile('Launchpad MK2').modelType, 'classic');
    assert.equal(createDeviceProfile('Launchpad Mini MK3 MIDI').modelType, 'mk3');
    assert.equal(createDeviceProfile('Launchpad X').modelType, 'mk3');
    assert.equal(createDeviceProfile('Launchpad X LPX MIDI').modelType, 'mk3');
    assert.equal(createDeviceProfile('LPX MIDI').modelType, 'mk3');
    assert.equal(createDeviceProfile('MIDIIN2 (LPMiniMK3 MIDI)').modelType, 'mk3');
    assert.equal(createDeviceProfile('Launchpad Pro').modelType, 'pro');
    assert.equal(createDeviceProfile('Launchpad Pro MK3').modelType, 'pro-mk3');
});

test('LaunchpadLegacy maps notes, CCs and colors accurately', () => {
    const profile = new LaunchpadLegacy(null, null);

    // Coordinate parsing
    assert.deepEqual(profile.parseMessage([0x90, 0x00, 127]), { x: 0, y: 0, pressed: true });
    assert.deepEqual(profile.parseMessage([0x90, 0x10, 127]), { x: 0, y: 1, pressed: true });
    assert.deepEqual(profile.parseMessage([0x90, 0x77, 127]), { x: 7, y: 7, pressed: true });
    assert.deepEqual(profile.parseMessage([0x90, 0x08, 127]), { x: 8, y: 0, pressed: true }); // Scene button 0
    assert.deepEqual(profile.parseMessage([0x90, 0x78, 0]), { x: 8, y: 7, pressed: false }); // Scene button 7 release
    assert.deepEqual(profile.parseMessage([0x80, 0x00, 0]), { x: 0, y: 0, pressed: false }); // Note off
    assert.deepEqual(profile.parseMessage([0xB0, 104, 127]), { x: 0, y: -1, pressed: true }); // Automap button 0
    assert.deepEqual(profile.parseMessage([0xB0, 111, 0]), { x: 7, y: -1, pressed: false }); // Automap button 7 release

    // Message building
    assert.deepEqual(profile.buildColorMessage(0, 0, 3), [0x90, 0x00, 3]);
    assert.deepEqual(profile.buildColorMessage(7, 7, 48), [0x90, 0x77, 48]);
    assert.deepEqual(profile.buildColorMessage(8, 0, 51), [0x90, 0x08, 51]);
    assert.deepEqual(profile.buildColorMessage(0, -1, 51), [0xB0, 104, 51]);

    // Color resolution with fallbacks
    assert.equal(profile.getColor('red'), 3);
    assert.equal(profile.getColor('green'), 48);
    assert.equal(profile.getColor('amber'), 51);
    assert.equal(profile.getColor('lime'), 49); // A mix of its own, no fallback
    assert.equal(profile.getColor('blue'), 48); // Fallback to green
    assert.equal(profile.getColor('purple'), 3); // Fallback to red
    assert.equal(profile.getColor('white'), 51); // Fallback to amber
});

test('LaunchpadRGB maps programmer layout and 127-color palette accurately', async () => {
    const sentMessages = [];
    const mockOutput = {
        send: (bytes) => sentMessages.push(Array.from(bytes))
    };
    const profile = createDeviceProfile('Launchpad Mini MK3', mockOutput, null);

    // SysEx initialization
    await profile.initialize();
    assert.deepEqual(sentMessages[0], [0xF0, 0x00, 0x20, 0x29, 0x02, 0x0D, 0x0E, 0x01, 0xF7]);
    // RGB models clear pads and CCs rather than sending legacy CC 0
    assert.notDeepEqual(sentMessages[1], [0xB0, 0x00, 0x00]);
    assert.ok(sentMessages[1].length >= 240);
    assert.equal(sentMessages[1][0], 0x90);
    assert.equal(sentMessages[1][2], 0x00);

    // Coordinate parsing (11-88 decimal grid)
    assert.deepEqual(profile.parseMessage([0x90, 81, 127]), { x: 0, y: 0, pressed: true }); // Top-left
    assert.deepEqual(profile.parseMessage([0x90, 88, 127]), { x: 7, y: 0, pressed: true }); // Top-right
    assert.deepEqual(profile.parseMessage([0x90, 11, 127]), { x: 0, y: 7, pressed: true }); // Bottom-left
    assert.deepEqual(profile.parseMessage([0x90, 18, 127]), { x: 7, y: 7, pressed: true }); // Bottom-right
    assert.deepEqual(profile.parseMessage([0x90, 89, 127]), { x: 8, y: 0, pressed: true }); // Top Scene button
    assert.deepEqual(profile.parseMessage([0x90, 19, 0]), { x: 8, y: 7, pressed: false }); // Bottom Scene release
    // The Mini Mk3 sends its scene buttons as CC 89 (top) to 19 (bottom), not as notes
    assert.deepEqual(profile.parseMessage([0xB0, 89, 127]), { x: 8, y: 0, pressed: true }); // Top Scene button (CC)
    assert.deepEqual(profile.parseMessage([0xB0, 29, 127]), { x: 8, y: 6, pressed: true });
    assert.deepEqual(profile.parseMessage([0xB0, 19, 0]), { x: 8, y: 7, pressed: false }); // Bottom Scene release (CC)
    assert.equal(profile.parseMessage([0xB0, 9, 127]), null);
    assert.equal(profile.parseMessage([0xB0, 99, 127]), null); // Logo, not a scene button
    // Mini Mk3 in Programmer Mode uses CC 91-98 for top row
    assert.deepEqual(profile.parseMessage([0xB0, 91, 127]), { x: 0, y: -1, pressed: true }); // Top Automap 0

    // Message building
    assert.deepEqual(profile.buildColorMessage(0, 0, 5), [0x90, 81, 5]); // Top-left red
    assert.deepEqual(profile.buildColorMessage(7, 7, 21), [0x90, 18, 21]); // Bottom-right green
    assert.deepEqual(profile.buildColorMessage(8, 0, 45), [0xB0, 89, 45]); // Scene 0 blue
    assert.deepEqual(profile.buildColorMessage(0, -1, 13), [0xB0, 91, 13]); // Automap 0 yellow (CC 91 on Mk3)

    // Launchpad MK2 uses CC 104-111 and Session Mode SysEx (layout 0x00)
    const mk2Messages = [];
    const mk2MockOutput = { send: (bytes) => mk2Messages.push(Array.from(bytes)) };
    const mk2Profile = createDeviceProfile('Launchpad MK2', mk2MockOutput, null);
    await mk2Profile.initialize();
    assert.deepEqual(mk2Messages[0], [0xF0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x22, 0x00, 0xF7]);
    assert.deepEqual(mk2Profile.parseMessage([0xB0, 104, 127]), { x: 0, y: -1, pressed: true }); // Top Automap 0 on MK2
    assert.deepEqual(mk2Profile.buildColorMessage(0, -1, 13), [0xB0, 104, 13]); // Automap 0 on MK2

    // Native RGB colors: amber and orange must be distinct
    assert.equal(profile.getColor('orange'), 9);
    assert.equal(profile.getColor('amber'), 96);
    assert.notEqual(profile.getColor('amber'), profile.getColor('orange'));
    assert.equal(profile.getColor('blue'), 45);
    assert.equal(profile.getColor('cyan'), 37);
    assert.equal(profile.getColor('purple'), 49);
    assert.equal(profile.getColor('magenta'), 53);
    assert.equal(profile.getColor('pink'), 57);
    assert.equal(profile.getColor('white'), 3);
});

test('physicalInterface delegates to active DeviceProfile with batching', () => {
    const batches = [];
    const mockOutput = {
        send: (data) => batches.push(Array.from(data))
    };
    const profile = new LaunchpadLegacy(mockOutput, null);
    setDeviceProfile(profile);

    // Resolve color
    const red = getLpColor('red', 'full');
    assert.equal(red, 3);

    // Buffer updates
    setPhysicalColor(red, [0, 0]);
    setPhysicalColor(red, [1, 0]);
    assert.equal(batches.length, 0, 'No messages sent before flush');

    // Flush batch
    flushPhysicalColors();
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0], [0x90, 0x00, 3, 0x90, 0x01, 3]);

    // A newer colour for the same LED replaces the queued one
    const green = getLpColor('green', 'full');
    setPhysicalColor(red, [2, 0]);
    setPhysicalColor(green, [2, 0]);
    flushPhysicalColors();
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[1], [0x90, 0x02, green]);

    flushPhysicalColors();
    assert.equal(batches.length, 2, 'nothing left to send');

    setDeviceProfile(null);
});

test('DeviceProfile.readStatusBytes extracts status and data bytes with boundary checks and channel masking', () => {
    // Rejects null, undefined, and short messages
    assert.equal(DeviceProfile.readStatusBytes(null), null);
    assert.equal(DeviceProfile.readStatusBytes(undefined), null);
    assert.equal(DeviceProfile.readStatusBytes([]), null);
    assert.equal(DeviceProfile.readStatusBytes([0x90]), null);
    assert.equal(DeviceProfile.readStatusBytes([0x90, 0x10]), null);

    // Valid 3-byte array
    assert.deepEqual(DeviceProfile.readStatusBytes([0x90, 0x24, 0x7F]), {
        status: 0x90,
        data1: 0x24,
        data2: 0x7F
    });

    // Valid Uint8Array
    assert.deepEqual(DeviceProfile.readStatusBytes(new Uint8Array([0x80, 0x3C, 0x00])), {
        status: 0x80,
        data1: 0x3C,
        data2: 0x00
    });

    // Correctly strips channel nibble via 0xF0 mask
    // Note On channel 3 (0x92) -> status 0x90
    assert.deepEqual(DeviceProfile.readStatusBytes([0x92, 0x10, 0x64]), {
        status: 0x90,
        data1: 0x10,
        data2: 0x64
    });
    // Control Change channel 16 (0xBF) -> status 0xB0
    assert.deepEqual(DeviceProfile.readStatusBytes([0xBF, 0x68, 0x7F]), {
        status: 0xB0,
        data1: 0x68,
        data2: 0x7F
    });
    // Note Off channel 5 (0x84) -> status 0x80
    assert.deepEqual(DeviceProfile.readStatusBytes([0x84, 0x20, 0x00]), {
        status: 0x80,
        data1: 0x20,
        data2: 0x00
    });
});

test('LaunchpadRGB reads the Pro MK3 left column (CC 80 at the top to CC 10), and only there', async () => {
    const sent = [];
    const proMk3 = createDeviceProfile('Launchpad Pro MK3', { send: bytes => sent.push(Array.from(bytes)) }, null);
    assert.deepEqual(proMk3.parseMessage([0xB0, 80, 127]), { x: -1, y: 0, pressed: true }, 'Up');
    assert.deepEqual(proMk3.parseMessage([0xB0, 70, 0]), { x: -1, y: 1, pressed: false }, 'Down released');
    assert.deepEqual(proMk3.parseMessage([0xB0, 10, 127]), { x: -1, y: 7, pressed: true }, 'bottom of the column');
    assert.equal(proMk3.parseMessage([0xB0, 75, 127]), null, 'not a left-column CC');
    assert.deepEqual(proMk3.parseMessage([0xB0, 91, 127]), { x: 0, y: -1, pressed: true }, 'the top row is unchanged');
    assert.deepEqual(proMk3.buildColorMessage(-1, 0, 21), [0xB0, 80, 21]);
    assert.deepEqual(proMk3.buildColorMessage(-1, 1, 21), [0xB0, 70, 21]);
    assert.equal(proMk3.buildColorMessage(-1, 8, 21), null, 'corners have no LED');

    proMk3.clear();
    const cleared = sent.at(-1);
    for (let cc = 10; cc <= 80; cc += 10) {
        assert.ok(cleared.some((byte, i) => i % 3 === 0 && byte === 0xB0 && cleared[i + 1] === cc && cleared[i + 2] === 0), `CC ${cc} cleared`);
    }

    for (const name of ['Launchpad X', 'Launchpad Mini MK3', 'Launchpad Pro', 'Launchpad MK2']) {
        const other = createDeviceProfile(name, null, null);
        assert.equal(other.parseMessage([0xB0, 80, 127]), null, `${name} has no left-column arrows`);
    }
    const legacy = new LaunchpadLegacy(null, null, 'Launchpad S');
    assert.equal(legacy.buildColorMessage(-1, 0, 48), null, 'nor do legacy models');
});

test('buttons around the grid: every model lights the top row and the scene column, the Pros also the left column and the bottom row', () => {
    // Programmer mode numbers each LED "row column" over a 10x10 layout, 0 at the bottom left.
    const pro = createDeviceProfile('Launchpad Pro', null, null);
    const proMk3 = createDeviceProfile('Launchpad Pro MK3', null, null);
    for (const profile of [pro, proMk3]) {
        assert.deepEqual(profile.buildColorMessage(0, -1, 5), [0xB0, 91, 5], `${profile.name}: top row, left end`);
        assert.deepEqual(profile.buildColorMessage(8, 0, 5), [0xB0, 89, 5], `${profile.name}: scene column, top`);
        assert.deepEqual(profile.buildColorMessage(-1, 0, 5), [0xB0, 80, 5], `${profile.name}: left column, top`);
        assert.deepEqual(profile.buildColorMessage(-1, 7, 5), [0xB0, 10, 5], `${profile.name}: left column, bottom`);
        assert.deepEqual(profile.buildColorMessage(0, 8, 5), [0xB0, 1, 5], `${profile.name}: bottom row, left end`);
        assert.deepEqual(profile.buildColorMessage(7, 8, 5), [0xB0, 8, 5], `${profile.name}: bottom row, right end`);
        for (const [x, y] of [[-1, -1], [8, -1], [-1, 8], [8, 8], [9, 0], [0, 9], [0, -2]]) {
            assert.equal(profile.buildColorMessage(x, y, 5), null, `${profile.name}: no LED at ${x},${y}`);
        }
    }

    const sent = [];
    createDeviceProfile('Launchpad Pro', { send: bytes => sent.push(Array.from(bytes)) }, null).clear();
    const cleared = sent.at(-1);
    const clearsCc = cc => cleared.some((byte, i) => i % 3 === 0 && byte === 0xB0 && cleared[i + 1] === cc && cleared[i + 2] === 0);
    for (const cc of [10, 80, 1, 8, 19, 89]) assert.ok(clearsCc(cc), `the Pro clears CC ${cc}`);

    const models = [
        ['Launchpad Mini MK3', [0xB0, 91, 5], 0xB0],
        ['Launchpad X', [0xB0, 91, 5], 0xB0],
        ['Launchpad MK2', [0xB0, 104, 5], 0x90] // the only one with notes on the scene column
    ];
    for (const [name, topLeft, sceneStatus] of models) {
        const profile = createDeviceProfile(name, null, null);
        assert.deepEqual(profile.buildColorMessage(0, -1, 5), topLeft, `${name}: top row`);
        assert.deepEqual(profile.buildColorMessage(8, 7, 5), [sceneStatus, 19, 5], `${name}: scene column, bottom`);
        assert.equal(profile.buildColorMessage(-1, 0, 5), null, `${name}: no left column`);
        assert.equal(profile.buildColorMessage(0, 8, 5), null, `${name}: no bottom row`);
    }

    const legacy = new LaunchpadLegacy(null, null, 'Launchpad Mini');
    assert.deepEqual(legacy.buildColorMessage(7, -1, 51), [0xB0, 111, 51], 'legacy: top row, right end');
    assert.deepEqual(legacy.buildColorMessage(8, 2, 51), [0x90, 40, 51], 'legacy: scene column');
    for (const [x, y] of [[-1, 0], [0, 8], [8, -1], [8, 8]]) {
        assert.equal(legacy.buildColorMessage(x, y, 51), null, `legacy: no LED at ${x},${y}`);
    }
});

test('every RGB colour has its own shades, darker at each lower level', () => {
    // Palette entries as printed in the Launchpad X, Mini Mk3 and Pro Mk3 manuals (identical in all three).
    const printed = {
        1: [179, 179, 179], 2: [221, 221, 221], 3: [255, 255, 255],
        5: [255, 97, 97], 6: [221, 97, 97], 7: [179, 97, 97],
        9: [255, 179, 97], 10: [221, 140, 97], 11: [179, 118, 97],
        13: [255, 255, 97], 14: [221, 221, 97], 15: [179, 179, 97],
        17: [194, 255, 97], 18: [161, 221, 97], 19: [129, 179, 97],
        21: [97, 255, 97], 22: [97, 221, 97], 23: [97, 179, 97],
        33: [97, 255, 233], 34: [97, 221, 194], 35: [97, 179, 150],
        37: [97, 238, 255], 38: [97, 199, 221], 39: [97, 161, 179],
        41: [97, 199, 255], 42: [97, 161, 221], 43: [97, 129, 179],
        45: [97, 97, 255], 46: [97, 97, 221], 47: [97, 97, 179],
        49: [161, 97, 255], 50: [129, 97, 221], 51: [118, 97, 179],
        53: [255, 97, 255], 54: [221, 97, 221], 55: [179, 97, 179],
        57: [255, 97, 194], 58: [221, 97, 161], 59: [179, 97, 140],
        96: [255, 194, 97], 99: [221, 204, 97], 100: [179, 161, 97]
    };
    const { colorPalette } = new LaunchpadRGB(null, null, 'Launchpad X', { modelType: 'mk3', productId: 0x0C, isMk3: true, isPro: false });
    const seen = new Map();
    for (const [color, levels] of Object.entries(colorPalette)) {
        if (color === 'off') continue;
        const peaks = ['full', 'medium', 'low'].map(level => {
            const entry = levels[level];
            assert.ok(printed[entry], `${color} ${level}: add entry ${entry} from the manual to this test`);
            assert.ok(!seen.has(entry), `${color} ${level} is the same shade as ${seen.get(entry)}`);
            seen.set(entry, `${color} ${level}`);
            return Math.max(...printed[entry]);
        });
        assert.ok(peaks[0] > peaks[1] && peaks[1] > peaks[2], `${color} does not get darker: ${peaks}`);
    }
});

test('every colour of the app is known to the screen, to both Launchpad families and to the translations', async () => {
    const { ANIMATION_COLOR_TIERS, LEGACY_COLOR_FALLBACKS } = await import('../js/constants.js');
    const { webColorMap } = await import('../js/webInterface.js');
    const { readFileSync } = await import('node:fs');
    const rgb = new LaunchpadRGB(null, null, 'Launchpad X', { modelType: 'mk3', productId: 0x0C, isMk3: true, isPro: false });
    const legacy = new LaunchpadLegacy(null, null, 'Launchpad Mini');
    const names = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
    for (const [color, tier] of Object.entries(ANIMATION_COLOR_TIERS)) {
        assert.ok(webColorMap[color], `${color} on screen`);
        assert.ok(rgb.colorPalette[color], `${color} on RGB models`);
        assert.equal(Boolean(legacy.colorPalette[color]), tier === 'legacy', `${color} on bicolour models`);
        assert.equal(Boolean(LEGACY_COLOR_FALLBACKS[color]), tier === 'rgb', `${color} replacement`);
        assert.ok(names[`creator.led${color[0].toUpperCase()}${color.slice(1)}`], `${color} name`);
    }
});
