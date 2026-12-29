/**
 * A new Studio project is designed for the connected Launchpad; a project that
 * was already changed, or imported, never changes its target by itself.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs();
const getStubElement = globalThis.document.getElementById;
globalThis.document.getElementById = (id) => {
    const element = getStubElement(id);
    element.options ??= [];
    return element;
};

const { initializeProjectCreator, openCreator } = await import('../js/creator/index.js');
const { creatorSession } = await import('../js/projectCreatorState.js');
const { createDraft } = await import('../js/projectCreatorModel.js');
const { setDeviceProfile } = await import('../js/physicalInterface.js');
const { LaunchpadLegacy } = await import('../js/midi-profiles/LaunchpadLegacy.js');
const { LaunchpadRGB } = await import('../js/midi-profiles/LaunchpadRGB.js');
const { detectModel } = await import('../js/midi-profiles/modelDetection.js');

initializeProjectCreator();

const output = { send() {} };
const connectLegacy = () => setDeviceProfile(new LaunchpadLegacy(output, null));
const connectRgb = () => setDeviceProfile(new LaunchpadRGB(output, null, 'Launchpad MK2', detectModel('Launchpad MK2')));
const disconnect = () => setDeviceProfile(null);
const target = () => creatorSession.getDraft().targetDevice;
const element = id => globalThis.document.getElementById(id);

test.beforeEach(() => {
    creatorSession.close();
    disconnect();
});

test('a new project takes the type of the connected Launchpad, or RGB without one', () => {
    for (const [connect, expected] of [[connectLegacy, 'legacy'], [connectRgb, 'rgb'], [disconnect, 'rgb']]) {
        connect();
        openCreator();
        assert.equal(target(), expected);
        assert.equal(element('creator-target-device').value, expected);
        assert.equal(creatorSession.isDirty(), false, 'nothing to save');
        assert.equal(element('creator-target-warning').hidden, true, 'no warning on a new project');
        assert.equal(element('creator-target-legacy-note').hidden, expected !== 'legacy');
        creatorSession.close();
    }
});

test('an untouched new project follows a Launchpad connected later, and keeps it once unplugged', () => {
    openCreator();
    connectLegacy();
    assert.equal(target(), 'legacy');
    assert.equal(element('creator-target-device').value, 'legacy', 'the menu follows');
    assert.equal(creatorSession.isDirty(), false);
    disconnect();
    assert.equal(target(), 'legacy');
});

test('a project already changed keeps its target, even once saved', () => {
    openCreator();
    creatorSession.setName('Mine');
    creatorSession.markSaved();
    connectLegacy();
    assert.equal(target(), 'rgb');
    assert.equal(element('creator-target-warning').hidden, false, 'the warning explains the difference');
});

test('an imported project keeps its target', () => {
    creatorSession.open(createDraft('Imported', null, { targetDevice: 'rgb' }));
    connectLegacy();
    assert.equal(target(), 'rgb');
});
