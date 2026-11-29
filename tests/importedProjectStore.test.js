/**
 * Tests for js/importedProjectStore.js against fake-indexeddb: the archive is
 * copied into browser storage, records can be listed, replaced and deleted, and
 * stored blobs survive the round trip (so imported projects work after restart).
 */
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';

const {
    createImportedProjectRecord,
    createImportedFileMap,
    listImportedProjectRecords,
    saveImportedProjectRecord,
    deleteImportedProjectRecord,
    clearImportedProjectRecords
} = await import('../js/importedProjectStore.js');

const uniqueId = name => `store-test-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function manifest(id, name = 'Stored project') {
    return {
        id,
        name,
        artist: 'Artist',
        pages: [{ name: 'Page 1', sounds: Array.from({ length: 64 }, () => []) }]
    };
}

function archive() {
    return new Map([
        ['samples/page-1/pad-1.wav', new Blob(['RIFF'], { type: 'audio/wav' })],
        ['samples/page-1/pad-2.wav', new Blob(['RIFF2'], { type: 'audio/wav' })]
    ]);
}

test('saves and lists a project with its files as blobs', async () => {
    const id = uniqueId('roundtrip');
    const record = createImportedProjectRecord(manifest(id), archive(), 'project.zip');
    assert.deepEqual(record.files.map(file => file.path), [
        'samples/page-1/pad-1.wav',
        'samples/page-1/pad-2.wav'
    ]);

    await saveImportedProjectRecord(record);
    const stored = (await listImportedProjectRecords()).find(entry => entry.id === id);

    assert.ok(stored, 'the record is listed');
    assert.equal(stored.sourceName, 'project.zip');
    assert.equal(stored.manifest.name, 'Stored project');
    assert.equal(stored.files.length, 2);
    assert.equal(stored.files[0].name, 'pad-1.wav');

    const fileMap = createImportedFileMap(stored);
    assert.ok(fileMap.get('samples/page-1/pad-1.wav') instanceof Blob, 'the blob survives IndexedDB');
    assert.equal(await fileMap.get('samples/page-1/pad-1.wav').text(), 'RIFF');

    await deleteImportedProjectRecord(id);
    assert.equal((await listImportedProjectRecords()).some(entry => entry.id === id), false);
});

test('saving the same id replaces the stored project', async () => {
    const id = uniqueId('replace');
    await saveImportedProjectRecord(createImportedProjectRecord(manifest(id, 'First'), archive()));
    await saveImportedProjectRecord(createImportedProjectRecord(manifest(id, 'Second'), archive()));

    const matches = (await listImportedProjectRecords()).filter(entry => entry.id === id);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].manifest.name, 'Second');

    await deleteImportedProjectRecord(id);
});

test('the stored manifest is a snapshot, not a reference to the caller object', async () => {
    const id = uniqueId('snapshot');
    const source = manifest(id, 'Original name');
    const record = createImportedProjectRecord(source, archive());
    source.name = 'Mutated afterwards';

    await saveImportedProjectRecord(record);
    const stored = (await listImportedProjectRecords()).find(entry => entry.id === id);
    assert.equal(stored.manifest.name, 'Original name');

    await deleteImportedProjectRecord(id);
});

test('clears every saved project', async () => {
    await saveImportedProjectRecord(createImportedProjectRecord(manifest(uniqueId('clear-a')), archive()));
    await saveImportedProjectRecord(createImportedProjectRecord(manifest(uniqueId('clear-b')), archive()));

    await clearImportedProjectRecords();

    assert.deepEqual(await listImportedProjectRecords(), []);
});

test('lists newest projects first', async () => {
    const olderId = uniqueId('older');
    const newerId = uniqueId('newer');
    const older = createImportedProjectRecord(manifest(olderId), archive());
    const newer = createImportedProjectRecord(manifest(newerId), archive());
    older.importedAt = 1000;
    newer.importedAt = 2000;

    await saveImportedProjectRecord(older);
    await saveImportedProjectRecord(newer);
    const ids = (await listImportedProjectRecords()).map(entry => entry.id);

    assert.ok(ids.indexOf(newerId) < ids.indexOf(olderId));

    await deleteImportedProjectRecord(olderId);
    await deleteImportedProjectRecord(newerId);
});
