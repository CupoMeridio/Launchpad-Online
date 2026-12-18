/**
 * A browser can leave an IndexedDB open request pending (storage blocked or
 * suspended). The store must time out instead of leaving the caller waiting
 * forever. This file intentionally does not install fake-indexeddb.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

test('opening IndexedDB times out instead of hanging', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.indexedDB = { open: () => ({}) };

    const { listImportedProjectRecords } = await import('../js/importedProjectStore.js');
    const pending = assert.rejects(() => listImportedProjectRecords(), /Timed out opening the project store/);

    t.mock.timers.tick(5000);
    await pending;
});
