/**
 * Integration tests for js/audio.js on a mock Web Audio graph: loading,
 * failure reporting, and playback keys (restart / isolation).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createRecordingSink } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();

// ---- Mock Web Audio ------------------------------------------------------------
class MockAudioBuffer {
    constructor({ length = 44100, duration = 1 } = {}) {
        this.length = length;
        this.duration = duration;
    }
}
globalThis.AudioBuffer = MockAudioBuffer;

const sources = [];
let decodeBehavior = () => new MockAudioBuffer();

globalThis.AudioContext = class MockAudioContext {
    constructor() {
        this.state = 'running';
        this.destination = {};
        this.resumeCalls = 0;
    }
    createAnalyser() {
        return { connect() {}, fftSize: 0, smoothingTimeConstant: 0 };
    }
    createBufferSource() {
        const source = {
            buffer: null,
            started: false,
            stopped: false,
            connect() {},
            disconnect() {},
            start() { this.started = true; },
            stop() { this.stopped = true; }
        };
        sources.push(source);
        return source;
    }
    async decodeAudioData(arrayBuffer) {
        return decodeBehavior(arrayBuffer);
    }
    async resume() {
        this.resumeCalls++;
        this.state = 'running';
    }
    async close() {}
};

const { setLogSink } = await import('../js/logger.js');
const logSink = createRecordingSink();
setLogSink(logSink);
const { audioEngine } = await import('../js/audio.js');
await audioEngine.init();

const okResponse = () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) });
/** The error logged for a URL, as "message" text. */
const loggedFailure = (url) => logSink.entries.find(([level, message]) => level === 'error' && message.includes(url))?.[2]?.message;

test('loadSound decodes a sample', async () => {
    globalThis.fetch = async () => okResponse();
    decodeBehavior = () => new MockAudioBuffer({ duration: 2 });

    const buffer = await audioEngine.loadSound('ok.wav');
    assert.equal(buffer.duration, 2);
});

test('loadSound returns null instead of throwing, and logs why', async () => {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal(await audioEngine.loadSound('offline.wav'), null);
    assert.equal(loggedFailure('offline.wav'), 'Failed to fetch');

    globalThis.fetch = async () => ({ ok: false, status: 404 });
    assert.equal(await audioEngine.loadSound('missing.wav'), null);
    assert.equal(loggedFailure('missing.wav'), 'HTTP 404');

    globalThis.fetch = async () => okResponse();
    decodeBehavior = () => { throw new Error('NotSupportedError: codec'); };
    assert.equal(await audioEngine.loadSound('weird.xyz'), null);
    assert.equal(loggedFailure('weird.xyz'), 'NotSupportedError: codec');

    decodeBehavior = () => new MockAudioBuffer({ length: 0, duration: 0 });
    assert.equal(await audioEngine.loadSound('empty.wav'), null, 'a file with no sound is a failure too');
    assert.equal(loggedFailure('empty.wav'), 'The audio file is empty');
});

test('loadBuffers reports failed samples to the user once', async () => {
    globalThis.fetch = async (url) => (url.includes('bad') ? { ok: false, status: 500 } : okResponse());
    decodeBehavior = () => new MockAudioBuffer();
    const before = elements.get('notification-container')?.children.length ?? 0;

    const result = await audioEngine.loadBuffers(['a.wav', 'bad1.wav', 'b.wav', 'bad2.wav']);

    assert.deepEqual([...result.keys()].sort(), ['a.wav', 'b.wav']);
    const added = elements.get('notification-container').children.slice(before).map(n => n.textContent);
    assert.deepEqual(added, ['audio.loadFailures'], 'one translated warning for all failures');
});

test('re-playing the same key restarts it; other keys keep playing', () => {
    sources.length = 0;
    const buffer = new MockAudioBuffer({ duration: 1.5 });

    assert.equal(audioEngine.playBuffer(buffer, 'project:0:1'), 1.5);
    audioEngine.playBuffer(buffer, 'project:0:2');
    audioEngine.playBuffer(buffer, 'project:0:1');

    assert.equal(sources.length, 3);
    assert.deepEqual(sources.map(s => s.stopped), [true, false, false], 'only the previous source of the same pad stops');
    assert.ok(sources.every(s => s.started));
});

test('a finished sound frees its key without affecting a newer one', () => {
    sources.length = 0;
    const buffer = new MockAudioBuffer();
    audioEngine.playBuffer(buffer, 'k');
    const first = sources[0];
    audioEngine.playBuffer(buffer, 'k');
    first.onended?.(); // late end of the replaced source

    audioEngine.stopSound('k');
    assert.equal(sources[1].stopped, true, 'the newer source was still tracked and could be stopped');
});

test('draft sounds can be stopped without touching project or preview sounds', () => {
    sources.length = 0;
    const buffer = new MockAudioBuffer();
    audioEngine.playBuffer(buffer, 'project:0:0');
    audioEngine.playBuffer(buffer, 'draft:0:0');
    audioEngine.playBuffer(buffer, 'draft:1:5');
    audioEngine.playBuffer(buffer, 'preview');

    audioEngine.stopSoundsWithPrefix('draft:');
    assert.deepEqual(sources.map(s => s.stopped), [false, true, true, false]);

    audioEngine.stopAllSounds();
    assert.ok(sources.every(s => s.stopped));
    assert.equal(audioEngine.activeSources.size, 0);
});

test('a step without a buffer plays nothing', () => {
    sources.length = 0;
    assert.equal(audioEngine.playBuffer(null, 'x'), 0);
    assert.equal(sources.length, 0);
});

test('a sound the browser refuses to play returns 0 and is not tracked', () => {
    sources.length = 0;
    const createBufferSource = audioEngine.audioContext.createBufferSource;
    audioEngine.audioContext.createBufferSource = function () {
        const source = createBufferSource.call(this);
        source.start = () => { throw new Error('InvalidStateError'); };
        return source;
    };
    try {
        assert.equal(audioEngine.playBuffer(new MockAudioBuffer(), 'refused'), 0);
        assert.equal(audioEngine.activeSources.has('refused'), false);
    } finally {
        audioEngine.audioContext.createBufferSource = createBufferSource;
    }
});

test('a suspended context is resumed when a sound is played', () => {
    audioEngine.audioContext.state = 'suspended';
    const resumesBefore = audioEngine.audioContext.resumeCalls;
    audioEngine.playBuffer(new MockAudioBuffer(), 'resume');
    assert.equal(audioEngine.audioContext.resumeCalls, resumesBefore + 1);
});

test('decodeAudioFile rejects files that decode to an empty buffer', async () => {
    const file = { arrayBuffer: async () => new ArrayBuffer(4) };
    decodeBehavior = () => new MockAudioBuffer({ duration: 3 });
    assert.equal((await audioEngine.decodeAudioFile(file)).duration, 3);

    decodeBehavior = () => new MockAudioBuffer({ length: 0, duration: 0 });
    await assert.rejects(audioEngine.decodeAudioFile(file), /empty/);
});
