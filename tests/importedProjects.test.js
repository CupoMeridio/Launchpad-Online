/**
 * Tests for js/importedProjects.js: stored records become project-browser
 * entries with ids that never collide with built-in projects, and a playable
 * project is rebuilt with fresh object URLs on demand.
 */
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecordingSink } from './helpers/browserStubs.js';

const { setLogSink } = await import('../js/logger.js');
setLogSink(createRecordingSink());

const {
    createUniqueProjectId,
    loadImportedProjectEntries,
    buildImportedRuntimeProject,
    persistImportedProject,
    removeSavedImportedProject,
    clearSavedImportedProjects
} = await import('../js/importedProjects.js');
const { createImportedProjectRecord, saveImportedProjectRecord, deleteImportedProjectRecord } =
    await import('../js/importedProjectStore.js');

const uniqueId = name => `imported-test-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function manifest(id, name = 'Saved project') {
    return {
        id,
        name,
        pages: [{ name: 'Page 1', sounds: Array.from({ length: 64 }, () => []) }]
    };
}

function archive() {
    return new Map([['samples/page-1/pad-1.wav', new Blob(['RIFF'], { type: 'audio/wav' })]]);
}

test('createUniqueProjectId avoids collisions with built-in and imported ids', () => {
    const used = new Set(['faded', 'faded-imported']);

    assert.equal(createUniqueProjectId('faded', used), 'faded-imported-2');
    assert.equal(createUniqueProjectId('brand-new', used), 'brand-new');
    assert.equal(createUniqueProjectId('', used), 'imported-project');
});

test('stored projects become catalog entries that keep the storage id', async () => {
    const collidingId = 'faded';
    const ownId = uniqueId('own');
    // Use a unique store id for the colliding record so repeated runs stay clean.
    const collidingStoreId = uniqueId('colliding');
    const colliding = createImportedProjectRecord(manifest(collidingStoreId, 'Saved Faded'), archive());
    // Simulate a manifest exported from the built-in project: the display id
    // collides, while the store key stays unique for this test run.
    colliding.manifest.id = collidingId;
    await saveImportedProjectRecord(colliding);
    await saveImportedProjectRecord(createImportedProjectRecord(manifest(ownId), archive()));

    const { entries, skipped } = await loadImportedProjectEntries([
        { id: 'faded' },
        { id: 'weapon' }
    ]);

    const fadedEntry = entries.find(entry => entry.storageId === collidingStoreId);
    const ownEntry = entries.find(entry => entry.storageId === ownId);
    assert.equal(skipped, 0);
    assert.equal(fadedEntry.id, 'faded-imported', 'the built-in id is not reused');
    assert.equal(fadedEntry.imported, true);
    assert.ok(fadedEntry.record, 'the raw record travels with the entry');
    assert.equal(ownEntry.id, ownId);

    await deleteImportedProjectRecord(collidingStoreId);
    await deleteImportedProjectRecord(ownId);
});

test('persistImportedProject saves a snapshot and requests persistent storage', async () => {
    const id = uniqueId('persist');
    const saved = [];
    let persistRequests = 0;

    const result = await persistImportedProject(
        { manifest: manifest(id), fileMap: archive(), sourceName: 'persist.zip' },
        {
            saveRecord: async record => { saved.push(record); },
            requestPersist: async () => { persistRequests += 1; return true; }
        }
    );

    assert.equal(result.persisted, true);
    assert.equal(result.error, undefined);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, id);
    assert.equal(saved[0].sourceName, 'persist.zip');
    assert.equal(saved[0].manifest.name, 'Saved project');
    assert.equal(persistRequests, 1, 'the browser is asked to keep the data');
});

test('persistImportedProject reports a storage failure but keeps the record for the session', async () => {
    const id = uniqueId('persist-fail');
    let persistRequests = 0;

    const result = await persistImportedProject(
        { manifest: manifest(id), fileMap: archive() },
        {
            saveRecord: async () => { throw new Error('quota exceeded'); },
            requestPersist: async () => { persistRequests += 1; }
        }
    );

    assert.equal(result.persisted, false);
    assert.equal(result.error.message, 'quota exceeded');
    assert.equal(result.record.id, id, 'the caller can still play and list it for this session');
    assert.equal(persistRequests, 0, 'persistence is not requested after a failed save');
});

test('a refused persistent-storage request does not turn a successful save into a failure', async () => {
    const result = await persistImportedProject(
        { manifest: manifest(uniqueId('persist-refused')), fileMap: archive() },
        {
            saveRecord: async () => {},
            requestPersist: async () => { throw new Error('not allowed'); }
        }
    );

    assert.equal(result.persisted, true);
});

test('removeSavedImportedProject skips session-only projects and reports storage errors', async () => {
    let deletions = 0;
    const deleteRecord = async () => { deletions += 1; };

    assert.equal(
        await removeSavedImportedProject({ storageId: 'session-only', persisted: false }, { deleteRecord }),
        true
    );
    assert.equal(deletions, 0, 'nothing is stored for a session-only import');

    assert.equal(
        await removeSavedImportedProject(
            { storageId: 'saved' },
            { deleteRecord: async () => { throw new Error('unavailable'); } }
        ),
        false
    );
});

test('clearSavedImportedProjects reports whether the records were cleared', async () => {
    let clears = 0;
    assert.equal(await clearSavedImportedProjects({ clearRecords: async () => { clears += 1; } }), true);
    assert.equal(clears, 1);

    assert.equal(
        await clearSavedImportedProjects({ clearRecords: async () => { throw new Error('unavailable'); } }),
        false
    );
});

test('buildImportedRuntimeProject rebuilds object URLs from stored blobs', async () => {
    const id = uniqueId('runtime');
    const projectManifest = manifest(id);
    projectManifest.pages[0].sounds[0] = ['samples/page-1/pad-1.wav'];
    await saveImportedProjectRecord(createImportedProjectRecord(projectManifest, archive()));
    const { entries } = await loadImportedProjectEntries([]);
    const entry = entries.find(candidate => candidate.storageId === id);

    URL.createObjectURL = () => 'blob:saved-sample';

    const { project, objectUrls } = buildImportedRuntimeProject(entry);

    assert.equal(project.id, entry.id);
    assert.equal(project.storageId, id);
    assert.equal(project.imported, true);
    assert.deepEqual(project.pages[0].sounds[0], ['blob:saved-sample']);
    assert.deepEqual(objectUrls, ['blob:saved-sample']);

    await deleteImportedProjectRecord(id);
});
