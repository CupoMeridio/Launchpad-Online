/**
 * Tests for js/projectZip.js: turning a project manifest plus the files of an
 * imported archive into a project the performance player can load (packaged
 * assets become object URLs, bundled assets keep their paths).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';

const { buildPlayableViewProject, readProjectArchive, importProjectFromZip, exportProjectToZip, revokeObjectUrls } =
    await import('../js/projectZip.js');
const { buildDraftFromProject } = await import('../js/projectCreatorModel.js');

let nextUrl = 0;
const revokedUrls = [];

test.beforeEach(() => {
    nextUrl = 0;
    revokedUrls.length = 0;
    URL.createObjectURL = (file) => `blob:test-${++nextUrl}-${file.name}`;
    URL.revokeObjectURL = (url) => revokedUrls.push(url);
});

const file = (name) => ({ name });

function projectManifest(overrides = {}) {
    const sounds = Array.from({ length: 64 }, () => []);
    sounds[0] = ['samples/page-1/pad-1.wav'];
    return {
        id: 'zip-read',
        name: 'Zip Read',
        pages: [{ name: 'Page 1', sounds }],
        ...overrides
    };
}

async function zipFile(manifest, files = {}) {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(manifest));
    Object.entries(files).forEach(([path, content]) => zip.file(path, content));

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function archive() {
    return new Map([
        ['samples/page-1/pad-1.wav', file('pad-1.wav')],
        ['samples/cover.png', file('cover.png')],
        ['samples/background.mp4', file('background.mp4')]
    ]);
}

test('packaged samples and appearance assets become object URLs, bundled assets keep their path', () => {
    const projectData = {
        id: 'custom',
        name: 'Custom - Project',
        pages: [{
            name: 'Main',
            sounds: [['samples/page-1/pad-1.wav'], ['samples/page-1/pad-1.wav'], []]
        }],
        skinImage: 'samples/cover.png',
        iconImage: '',
        backgroundMedia: 'assets/videos/Neon Tunnel.webm',
        animations: []
    };

    const { project, objectUrls } = buildPlayableViewProject(projectData, archive());

    assert.match(project.pages[0].sounds[0][0], /^blob:test-/);
    assert.equal(project.pages[0].sounds[1][0], project.pages[0].sounds[0][0], 'a shared sample gets a single object URL');
    assert.deepEqual(project.pages[0].sounds[2], [], 'empty pads stay empty');
    assert.match(project.skinImage, /^blob:test-/);
    assert.equal(project.iconImage, '', 'empty assets stay empty');
    assert.equal(project.backgroundMedia, 'assets/videos/Neon Tunnel.webm', 'bundled assets keep their path');
    const [skinUrl, fileName] = project.skinImage.split('#');
    assert.equal(fileName, 'cover.png', 'the file name rides in the fragment: a blob URL has no extension');
    assert.deepEqual(objectUrls, [project.pages[0].sounds[0][0], skinUrl], 'the bare URLs are the ones to revoke');

    assert.equal(projectData.pages[0].sounds[0][0], 'samples/page-1/pad-1.wav', 'the source manifest is not mutated');
    assert.equal(projectData.skinImage, 'samples/cover.png');
});

test('an asset missing from the archive keeps its declared path', () => {
    const projectData = {
        id: 'custom',
        name: 'Custom',
        pages: [{ sounds: [['samples/page-1/missing.wav']] }]
    };

    const { project, objectUrls } = buildPlayableViewProject(projectData, archive());

    assert.equal(project.pages[0].sounds[0][0], 'samples/page-1/missing.wav');
    assert.deepEqual(objectUrls, []);
});

test('an exported archive contains a single project.json manifest', async () => {
    const draft = buildDraftFromProject(projectManifest({ skinImage: 'samples/cover.png' }));
    const { blob } = await exportProjectToZip(draft, JSZip);

    const zip = await JSZip.loadAsync(blob);
    const names = Object.keys(zip.files).filter(name => !zip.files[name].dir);
    assert.ok(names.includes('project.json'));
    assert.equal(names.filter(name => name.endsWith('.json')).length, 1, 'no <id>.json copy');
});

test('readProjectArchive only accepts project.json, not the first .json it finds', async () => {
    const zip = new JSZip();
    zip.file('something-else.json', JSON.stringify(projectManifest()));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

    await assert.rejects(() => readProjectArchive(buffer, JSZip), /No project\.json manifest/);
});

test('readProjectArchive reads manifest and files without building a Creator draft', async () => {
    const archive = await zipFile(projectManifest({ skinImage: 'samples/cover.png' }), {
        'samples/page-1/pad-1.wav': 'RIFF',
        'samples/cover.png': 'PNG'
    });

    const result = await readProjectArchive(archive, JSZip);

    assert.equal(result.manifest.name, 'Zip Read');
    assert.equal(result.fileMap.size, 2);
    assert.deepEqual(result.missingAssets, []);
    assert.equal('draft' in result, false, 'the player path does not build an editor draft');
});

test('readProjectArchive reports declared assets missing from the archive', async () => {
    const archive = await zipFile(projectManifest({ skinImage: 'samples/cover.png' }), {
        'samples/page-1/pad-1.wav': 'RIFF'
    });

    const { missingAssets } = await readProjectArchive(archive, JSZip);

    assert.deepEqual(missingAssets, ['samples/cover.png']);
});

test('readProjectArchive rejects an invalid manifest', async () => {
    const archive = await zipFile({ name: 'No id or pages' });

    await assert.rejects(() => readProjectArchive(archive, JSZip), /Invalid project/);
});

test('importProjectFromZip still returns a Creator draft', async () => {
    const archive = await zipFile(projectManifest(), { 'samples/page-1/pad-1.wav': 'RIFF' });

    const { draft, missingAssets } = await importProjectFromZip(archive, JSZip);

    assert.equal(draft.name, 'Zip Read');
    assert.deepEqual(missingAssets, []);
});

test('a failure while creating object URLs releases the ones already created', () => {
    URL.createObjectURL = (file) => {
        if (file.name === 'cover.png') throw new Error('boom');
        return `blob:${file.name}`;
    };
    const projectData = {
        id: 'custom',
        name: 'Custom',
        pages: [{ sounds: [['samples/page-1/pad-1.wav']] }],
        skinImage: 'samples/cover.png'
    };

    assert.throws(() => buildPlayableViewProject(projectData, archive()), /boom/);
    assert.deepEqual(revokedUrls, ['blob:pad-1.wav'], 'the URL created before the failure is revoked');
});

test('revokeObjectUrls releases every URL and tolerates already-revoked ones', () => {
    URL.revokeObjectURL = (url) => {
        revokedUrls.push(url);
        if (url === 'blob:gone') throw new Error('already revoked');
    };

    revokeObjectUrls(['blob:a', 'blob:gone', 'blob:b']);

    assert.deepEqual(revokedUrls, ['blob:a', 'blob:gone', 'blob:b']);
});
