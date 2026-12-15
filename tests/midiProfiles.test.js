import assert from 'node:assert/strict';
import test from 'node:test';

import { DeviceProfile } from '../js/midi-profiles/DeviceProfile.js';
import { LaunchpadLegacy } from '../js/midi-profiles/LaunchpadLegacy.js';
import { LaunchpadRGB } from '../js/midi-profiles/LaunchpadRGB.js';
import { ProfileRegistry } from '../js/midi-profiles/ProfileRegistry.js';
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

    const result = ProfileRegistry.findLaunchpadPorts(inputs.values(), outputs.values());
    assert.ok(result.input);
    assert.ok(result.output);
    assert.equal(result.input.name, 'Launchpad Mini MK3 LPMiniMK3 MIDI');
    assert.equal(result.output.name, 'Launchpad Mini MK3 LPMiniMK3 MIDI');

    // When no Launchpad is connected
    const emptyResult = ProfileRegistry.findLaunchpadPorts([].values(), [].values());
    assert.equal(emptyResult.input, null);
    assert.equal(emptyResult.output, null);
});

test('ProfileRegistry resolves Legacy vs RGB profile based on device name', () => {
    const legacyDevice = ProfileRegistry.getProfile('Launchpad S', null, null);
    assert.ok(legacyDevice instanceof LaunchpadLegacy);
    assert.equal(legacyDevice.type, 'legacy');

    const legacyMini = ProfileRegistry.getProfile('Launchpad Mini', null, null);
    assert.ok(legacyMini instanceof LaunchpadLegacy);

    const miniMk2Device = ProfileRegistry.getProfile('Launchpad Mini MK2', null, null);
    assert.ok(miniMk2Device instanceof LaunchpadLegacy, 'Mini Mk2 must resolve to Legacy bicolor profile');

    const mk2Device = ProfileRegistry.getProfile('Launchpad MK2', null, null);
    assert.ok(mk2Device instanceof LaunchpadRGB);
    assert.equal(mk2Device.type, 'rgb');
    assert.equal(mk2Device.productId, 0x18);

    const mk3Device = ProfileRegistry.getProfile('Launchpad Mini MK3 MIDI', null, null);
    assert.ok(mk3Device instanceof LaunchpadRGB);
    assert.equal(mk3Device.productId, 0x0D);

    const xDevice = ProfileRegistry.getProfile('Launchpad X LPX MIDI', null, null);
    assert.ok(xDevice instanceof LaunchpadRGB);
    assert.equal(xDevice.productId, 0x0C);

    const plainXDevice = ProfileRegistry.getProfile('Launchpad X', null, null);
    assert.ok(plainXDevice instanceof LaunchpadRGB, 'Launchpad X without LPX in string must resolve to RGB profile');
    assert.equal(plainXDevice.productId, 0x0C);

    const proDevice = ProfileRegistry.getProfile('Launchpad Pro MK3', null, null);
    assert.ok(proDevice instanceof LaunchpadRGB);
    assert.equal(proDevice.isPro, true);

    // Test getModelType classification
    assert.equal(ProfileRegistry.getModelType('Launchpad S'), 'classic');
    assert.equal(ProfileRegistry.getModelType('Launchpad Mini'), 'classic');
    assert.equal(ProfileRegistry.getModelType('Launchpad Mini MK2'), 'classic');
    assert.equal(ProfileRegistry.getModelType('Launchpad MK2'), 'classic');
    assert.equal(ProfileRegistry.getModelType('Launchpad Mini MK3 MIDI'), 'mk3');
    assert.equal(ProfileRegistry.getModelType('Launchpad X'), 'mk3');
    assert.equal(ProfileRegistry.getModelType('Launchpad X LPX MIDI'), 'mk3');
    assert.equal(ProfileRegistry.getModelType('LPX MIDI'), 'mk3');
    assert.equal(ProfileRegistry.getModelType('MIDIIN2 (LPMiniMK3 MIDI)'), 'mk3');
    assert.equal(ProfileRegistry.getModelType('Launchpad Pro'), 'pro');
    assert.equal(ProfileRegistry.getModelType('Launchpad Pro MK3'), 'pro-mk3');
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
    assert.deepEqual(profile.parseMessage([0xB0, 104, 127]), { x: 0, y: 8, pressed: true }); // Automap button 0
    assert.deepEqual(profile.parseMessage([0xB0, 111, 0]), { x: 7, y: 8, pressed: false }); // Automap button 7 release

    // Message building
    assert.deepEqual(profile.buildColorMessage(0, 0, 3), [0x90, 0x00, 3]);
    assert.deepEqual(profile.buildColorMessage(7, 7, 48), [0x90, 0x77, 48]);
    assert.deepEqual(profile.buildColorMessage(8, 0, 51), [0x90, 0x08, 51]);
    assert.deepEqual(profile.buildColorMessage(0, 8, 51), [0xB0, 104, 51]);

    // Color resolution with fallbacks
    assert.equal(profile.getColor('red').code, 3);
    assert.equal(profile.getColor('green').code, 48);
    assert.equal(profile.getColor('amber').code, 51);
    assert.equal(profile.getColor('blue').code, 48); // Fallback to green
    assert.equal(profile.getColor('purple').code, 3); // Fallback to red
    assert.equal(profile.getColor('white').code, 51); // Fallback to amber
});

test('LaunchpadRGB maps programmer layout and 127-color palette accurately', async () => {
    const sentMessages = [];
    const mockOutput = {
        send: (bytes) => sentMessages.push(Array.from(bytes))
    };
    const profile = new LaunchpadRGB(mockOutput, null, 'Launchpad Mini MK3');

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
    // Mini Mk3 in Programmer Mode uses CC 91-98 for top row
    assert.deepEqual(profile.parseMessage([0xB0, 91, 127]), { x: 0, y: 8, pressed: true }); // Top Automap 0

    // Message building
    assert.deepEqual(profile.buildColorMessage(0, 0, 5), [0x90, 81, 5]); // Top-left red
    assert.deepEqual(profile.buildColorMessage(7, 7, 21), [0x90, 18, 21]); // Bottom-right green
    assert.deepEqual(profile.buildColorMessage(8, 0, 45), [0x90, 89, 45]); // Scene 0 blue
    assert.deepEqual(profile.buildColorMessage(0, 8, 13), [0xB0, 91, 13]); // Automap 0 yellow (CC 91 on Mk3)

    // Launchpad MK2 uses CC 104-111 and Session Mode SysEx (layout 0x00)
    const mk2Messages = [];
    const mk2MockOutput = { send: (bytes) => mk2Messages.push(Array.from(bytes)) };
    const mk2Profile = new LaunchpadRGB(mk2MockOutput, null, 'Launchpad MK2');
    await mk2Profile.initialize();
    assert.deepEqual(mk2Messages[0], [0xF0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x22, 0x00, 0xF7]);
    assert.deepEqual(mk2Profile.parseMessage([0xB0, 104, 127]), { x: 0, y: 8, pressed: true }); // Top Automap 0 on MK2
    assert.deepEqual(mk2Profile.buildColorMessage(0, 8, 13), [0xB0, 104, 13]); // Automap 0 on MK2

    // Native RGB colors: amber and orange must be distinct
    assert.equal(profile.getColor('orange').code, 9);
    assert.equal(profile.getColor('amber').code, 11);
    assert.notEqual(profile.getColor('amber').code, profile.getColor('orange').code);
    assert.equal(profile.getColor('blue').code, 45);
    assert.equal(profile.getColor('cyan').code, 37);
    assert.equal(profile.getColor('purple').code, 53);
    assert.equal(profile.getColor('pink').code, 95);
    assert.equal(profile.getColor('white').code, 3);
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
    assert.equal(red.code, 3);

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
    assert.deepEqual(batches[1], [0x90, 0x02, green.code]);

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

test('LaunchpadRGB reads and lights the Pro MK3 left column (CC 80 at the top to CC 10), and only there', async () => {
    const sent = [];
    const proMk3 = new LaunchpadRGB({ send: bytes => sent.push(Array.from(bytes)) }, null, 'Launchpad Pro MK3');
    assert.deepEqual(proMk3.parseMessage([0xB0, 80, 127]), { x: -1, y: 0, pressed: true }, 'Up');
    assert.deepEqual(proMk3.parseMessage([0xB0, 70, 0]), { x: -1, y: 1, pressed: false }, 'Down released');
    assert.deepEqual(proMk3.parseMessage([0xB0, 10, 127]), { x: -1, y: 7, pressed: true }, 'bottom of the column');
    assert.equal(proMk3.parseMessage([0xB0, 75, 127]), null, 'not a left-column CC');
    assert.deepEqual(proMk3.parseMessage([0xB0, 91, 127]), { x: 0, y: 8, pressed: true }, 'the top row is unchanged');
    assert.deepEqual(proMk3.buildColorMessage(-1, 0, 21), [0xB0, 80, 21]);
    assert.deepEqual(proMk3.buildColorMessage(-1, 1, 21), [0xB0, 70, 21]);
    assert.equal(proMk3.buildColorMessage(-1, 8, 21), null);

    proMk3.clear();
    const cleared = sent.at(-1);
    for (let cc = 10; cc <= 80; cc += 10) {
        assert.ok(cleared.some((byte, i) => i % 3 === 0 && byte === 0xB0 && cleared[i + 1] === cc && cleared[i + 2] === 0), `CC ${cc} cleared`);
    }

    for (const name of ['Launchpad X', 'Launchpad Mini MK3', 'Launchpad Pro', 'Launchpad MK2']) {
        const other = new LaunchpadRGB(null, null, name);
        assert.equal(other.parseMessage([0xB0, 80, 127]), null, `${name} has no left-column arrows`);
        assert.equal(other.buildColorMessage(-1, 0, 21), null, `${name} lights nothing at x = -1`);
    }
    const legacy = new LaunchpadLegacy(null, null, 'Launchpad S');
    assert.equal(legacy.buildColorMessage(-1, 0, 48), null, 'nor do legacy models');
});
