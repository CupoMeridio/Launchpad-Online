/**
 * Integration test for the imported-project lifecycle, without app.js:
 * read a real .zip, persist it, simulate a restart (fresh catalog entries from
 * IndexedDB), rebuild its playable project and finally delete it.
 */
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';

const { readProjectArchive } = await import('../js/projectZip.js');
const { loadImportedProjectEntries, buildImportedRuntimeProject } = await import('../js/importedProjects.js');
const {
    createImportedProjectRecord,
    saveImportedProjectRecord,
    deleteImportedProjectRecord,
    listImportedProjectRecords
} = await import('../js/importedProjectStore.js');

const STORAGE_ID = `flow-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const CREATED_URLS = [];

function manifest() {
    const sounds = Array.from({ length: 64 }, () => []);
    sounds[0] = ['samples/page-1/pad-1.wav'];
    return {
        id: STORAGE_ID,
        name: 'Flow - Project',
        artist: 'Flow',
        difficulty: 'easy',
        origin: 'original',
        targetDevice: 'universal',
        pages: [{ name: 'Page 1', sounds }]
    };
}

async function zipBytes() {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(manifest()));
    zip.file('samples/page-1/pad-1.wav', 'RIFF');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

test('an imported project survives a simulated restart and can be deleted', async () => {
    URL.createObjectURL = (file) => {
        const url = `blob:flow-${file.name}`;
        CREATED_URLS.push(url);
        return url;
    };
    URL.revokeObjectURL = () => {};

    // Import: read the archive, then persist the copy.
    const archive = await readProjectArchive(await zipBytes(), JSZip);
    await saveImportedProjectRecord(
        createImportedProjectRecord(archive.manifest, archive.fileMap, 'flow.zip')
    );

    // Restart: the project list is rebuilt from IndexedDB only.
    const { entries, skipped } = await loadImportedProjectEntries([{ id: 'built-in' }]);
    const entry = entries.find(candidate => candidate.storageId === STORAGE_ID);
    assert.equal(skipped, 0);
    assert.ok(entry, 'the saved project is listed after restart');
    assert.equal(entry.name, 'Flow - Project');
    assert.equal(entry.imported, true);
    assert.equal(entry.record.files.length, 1);

    // Open: fresh object URLs are built from the stored blob.
    const { project, objectUrls } = buildImportedRuntimeProject(entry);
    assert.equal(project.id, entry.id);
    assert.equal(project.pages[0].sounds[0][0], 'blob:flow-pad-1.wav');
    assert.deepEqual(objectUrls, ['blob:flow-pad-1.wav']);

    // Delete: the record is gone and the next restart has no entry.
    await deleteImportedProjectRecord(STORAGE_ID);
    assert.equal((await listImportedProjectRecords()).some(record => record.id === STORAGE_ID), false);
    const afterRestart = await loadImportedProjectEntries([]);
    assert.equal(afterRestart.entries.some(candidate => candidate.storageId === STORAGE_ID), false);
});
