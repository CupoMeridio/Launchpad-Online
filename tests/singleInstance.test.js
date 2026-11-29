/**
 * Tests for js/singleInstance.js: the app warns when it is opened in a second
 * tab. Web Locks is the primary strategy; BroadcastChannel is the fallback,
 * and the warning dialog can be dismissed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installBrowserStubs, createRecordingSink } from './helpers/browserStubs.js';

const { elements } = installBrowserStubs();
const { setLogSink } = await import('../js/logger.js');
setLogSink(createRecordingSink());

const {
    initializeSingleInstanceGuard,
    showSingleInstanceWarning
} = await import('../js/singleInstance.js');

const settle = () => new Promise(resolve => setImmediate(resolve));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Web Locks: the first tab holds the lock without warning', async () => {
    let duplicates = 0;
    const requests = [];
    const locks = {
        request(name, options, callback) {
            requests.push({ name, ifAvailable: options?.ifAvailable });
            return Promise.resolve(callback({ name }));
        }
    };

    const mode = initializeSingleInstanceGuard({ locks, onDuplicate: () => { duplicates += 1; } });
    await settle();

    assert.equal(mode, 'locks');
    assert.equal(duplicates, 0);
    assert.deepEqual(requests, [{ name: 'launchpad-single-instance', ifAvailable: true }]);
});

test('Web Locks: a second tab warns once, then queues for the lock', async () => {
    let duplicates = 0;
    const requests = [];
    const locks = {
        request(_name, optionsOrCallback, maybeCallback) {
            const options = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback;
            const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
            requests.push({ ifAvailable: options?.ifAvailable });

            if (options?.ifAvailable) {
                // The lock is already held by another tab.
                return Promise.resolve(callback(null));
            }
            // Queued request: waits until the other tab releases the lock.
            return new Promise(() => {});
        }
    };

    const mode = initializeSingleInstanceGuard({ locks, onDuplicate: () => { duplicates += 1; } });
    await settle();

    assert.equal(mode, 'locks');
    assert.equal(duplicates, 1);
    assert.deepEqual(requests, [{ ifAvailable: true }, { ifAvailable: undefined }]);
});

test('BroadcastChannel: a probe answered by another tab warns', async () => {
    let duplicates = 0;

    class AnsweredChannel {
        constructor(name) {
            this.name = name;
        }

        postMessage(message) {
            if (message.type !== 'probe') return;
            queueMicrotask(() => {
                this.onmessage?.({ data: { type: 'occupied', from: 'other-tab', to: message.from } });
            });
        }
    }

    const mode = initializeSingleInstanceGuard({
        locks: null,
        Channel: AnsweredChannel,
        onDuplicate: () => { duplicates += 1; }
    });
    await settle();

    assert.equal(mode, 'channel');
    assert.equal(duplicates, 1);
});

test('BroadcastChannel: no reply within the window means a single instance', async () => {
    let duplicates = 0;

    class SilentChannel {
        constructor(name) {
            this.name = name;
        }

        postMessage() {}
    }

    const mode = initializeSingleInstanceGuard({
        locks: null,
        Channel: SilentChannel,
        onDuplicate: () => { duplicates += 1; },
        probeTimeoutMs: 5
    });
    await wait(20);

    assert.equal(mode, 'channel');
    assert.equal(duplicates, 0);
});

test('without Web Locks or BroadcastChannel the guard is skipped', () => {
    const mode = initializeSingleInstanceGuard({ locks: null, Channel: null, onDuplicate: () => assert.fail('must not warn') });
    assert.equal(mode, 'none');
});

test('the warning dialog opens once and can be dismissed', () => {
    showSingleInstanceWarning();
    const dialog = elements.get('single-instance-dialog');
    const dismiss = elements.get('single-instance-dismiss');

    assert.equal(dialog.getAttribute('open'), '');
    dismiss.dispatch('click');
    assert.equal(dialog.getAttribute('open'), null);
});
