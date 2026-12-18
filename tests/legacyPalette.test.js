/**
 * Which palette the lights on screen use: the Legacy bicolour one (RGB colours
 * shown as red / green / amber) or the full RGB one. A connected Launchpad
 * decides; without one, the model drawn on screen does.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs } from './helpers/browserStubs.js';

installBrowserStubs();
const { initLaunchpadView, setModelPreference, LAUNCHPAD_MODELS } = await import('../js/launchpadView.js');
const { getEffectiveWebColorName } = await import('../js/webInterface.js');
const { setDeviceProfile } = await import('../js/physicalInterface.js');

const profile = (type) => ({ type, name: type, midiOut: null, midiIn: null, getColor: () => null });
initLaunchpadView();

test('without a Launchpad, the model drawn on screen picks the palette', () => {
    setModelPreference(LAUNCHPAD_MODELS.CLASSIC);
    assert.equal(getEffectiveWebColorName('blue'), 'green', 'Classic: bicolour');
    setModelPreference(LAUNCHPAD_MODELS.MK3);
    assert.equal(getEffectiveWebColorName('blue'), 'blue', 'MK3: RGB');
});

test('a connected Launchpad picks the palette, whatever model is drawn', () => {
    setModelPreference(LAUNCHPAD_MODELS.MK3);
    setDeviceProfile(profile('legacy'));
    assert.equal(getEffectiveWebColorName('blue'), 'green', 'Legacy hardware: bicolour even on the MK3 drawing');

    setModelPreference(LAUNCHPAD_MODELS.CLASSIC);
    setDeviceProfile(profile('rgb'));
    assert.equal(getEffectiveWebColorName('blue'), 'blue', 'RGB hardware: RGB even on the Classic drawing');

    setDeviceProfile(null);
    assert.equal(getEffectiveWebColorName('blue'), 'green', 'unplugged: back to the drawing');
    setModelPreference(LAUNCHPAD_MODELS.AUTO);
});
