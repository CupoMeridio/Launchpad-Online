import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { addEventListener() {}, dispatchEvent() {} };
globalThis.document = {
    visibilityState: 'visible',
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
};
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };

const { setLogSink } = await import('../js/logger.js');
const { ProjectLoadError, describeProjectLoadError } = await import('../js/project.js');

// Silence diagnostics.
setLogSink({ log() {}, warn() {}, error() {} });
test.after(() => setLogSink(null));

test('project load errors map to translation keys, not to raw messages', () => {
    // Translations are not loaded in tests, so getTranslation returns the key itself.
    assert.equal(describeProjectLoadError(new ProjectLoadError('http', 'HTTP 404 loading x.json')), 'project.error.http');
    assert.equal(describeProjectLoadError(new ProjectLoadError('json', 'Invalid JSON')), 'project.error.json');
    assert.equal(describeProjectLoadError(new ProjectLoadError('timeout', 'slow')), 'project.error.timeout');
    assert.equal(describeProjectLoadError(new ProjectLoadError('offline', 'offline')), 'error.offline');
    assert.equal(describeProjectLoadError(new ProjectLoadError('validation', 'bad', { details: 'x' })), 'project.error.validation');
    assert.equal(describeProjectLoadError(new Error('unexpected')), 'project.error.unknown');

    const error = new ProjectLoadError('json', 'Invalid JSON', { cause: new SyntaxError('Unexpected token') });
    assert.equal(error.kind, 'json');
    assert.ok(error.cause instanceof SyntaxError);
});
