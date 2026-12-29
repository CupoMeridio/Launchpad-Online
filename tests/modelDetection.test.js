import assert from 'node:assert/strict';
import test from 'node:test';
import { detectModel } from '../js/midi-profiles/modelDetection.js';

// Characterization table: the complete detection result for the port names
// seen across operating systems and drivers (captured before refactoring).
const CASES = [
    ['', {isLaunchpad: false, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    [null, {isLaunchpad: false, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Ableton Push 2', {isLaunchpad: false, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad', {isLaunchpad: true, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad S', {isLaunchpad: true, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad Mini', {isLaunchpad: true, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad Mini MK2', {isLaunchpad: true, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad Mini MK3', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 13, isMk3: true, isPro: false, programmerPort: 2}],
    ['MIDIIN2 (LPMiniMK3 MIDI)', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 13, isMk3: true, isPro: false, programmerPort: 2}],
    ['LPMini MIDI', {isLaunchpad: true, family: 'legacy', modelType: 'classic', productId: null, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad MK2', {isLaunchpad: true, family: 'rgb', modelType: 'classic', productId: 24, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad mk 2', {isLaunchpad: true, family: 'rgb', modelType: 'classic', productId: 24, isMk3: false, isPro: false, programmerPort: 1}],
    ['Launchpad X', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 12, isMk3: true, isPro: false, programmerPort: 2}],
    ['Launchpad X LPX MIDI', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 12, isMk3: true, isPro: false, programmerPort: 2}],
    ['LPX MIDI', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 12, isMk3: true, isPro: false, programmerPort: 2}],
    ['Launchpad Pro', {isLaunchpad: true, family: 'rgb', modelType: 'pro', productId: 16, isMk3: false, isPro: true, programmerPort: 2}],
    ['Launchpad Pro MK3', {isLaunchpad: true, family: 'rgb', modelType: 'pro-mk3', productId: 14, isMk3: true, isPro: true, programmerPort: 1}],
    ['Launchpad Pro mk 3', {isLaunchpad: true, family: 'rgb', modelType: 'pro-mk3', productId: 14, isMk3: true, isPro: true, programmerPort: 1}],
    ['LPProMK3 MIDI', {isLaunchpad: true, family: 'rgb', modelType: 'pro-mk3', productId: 14, isMk3: true, isPro: true, programmerPort: 1}],
    ['LPPro MIDI', {isLaunchpad: true, family: 'rgb', modelType: 'pro', productId: 16, isMk3: false, isPro: true, programmerPort: 2}],
    ['  launchpad x  ', {isLaunchpad: true, family: 'rgb', modelType: 'mk3', productId: 12, isMk3: true, isPro: false, programmerPort: 2}]

];

test('detectModel identifies every known port name completely', () => {
    for (const [portName, expected] of CASES) {
        assert.deepEqual(detectModel(portName), expected, `port name: ${JSON.stringify(portName)}`);
    }
});

test('detectModel returns a fresh object each time', () => {
    const first = detectModel('Launchpad X');
    first.productId = 99;
    assert.equal(detectModel('Launchpad X').productId, 0x0C);
});
