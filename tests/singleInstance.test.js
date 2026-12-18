/**
 * Tests for js/singleInstance.js: the app warns when it is opened in a second
 * tab (through Web Locks), and the warning dialog can be dismissed.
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

test('Web Locks: the first tab holds the lock without warning', async () => {
    let duplicates = 0;
    const requests = [];
    const locks = {
        request(name, options, callback) {
            requests.push({ name, ifAvailable: options?.ifAvailable });
            return Promise.resolve(callback({ name }));
        }
    };

    const active = initializeSingleInstanceGuard({ locks, onDuplicate: () => { duplicates += 1; } });
    await settle();

    assert.equal(active, true);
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

    const active = initializeSingleInstanceGuard({ locks, onDuplicate: () => { duplicates += 1; } });
    await settle();

    assert.equal(active, true);
    assert.equal(duplicates, 1);
    assert.deepEqual(requests, [{ ifAvailable: true }, { ifAvailable: undefined }]);
});

test('without Web Locks the guard is skipped', () => {
    assert.equal(initializeSingleInstanceGuard({ locks: null, onDuplicate: () => assert.fail('must not warn') }), false);
});

test('the warning dialog opens once and can be dismissed', () => {
    showSingleInstanceWarning();
    const dialog = elements.get('single-instance-dialog');
    const dismiss = elements.get('single-instance-dismiss');

    assert.equal(dialog.getAttribute('open'), '');
    dismiss.dispatch('click');
    assert.equal(dialog.getAttribute('open'), null);
});
