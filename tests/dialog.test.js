import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from './helpers/browserStubs.js';
import { openDialog, closeDialog } from '../js/dialog.js';

test('falls back to the open attribute when showModal/close are unavailable', () => {
    const dialog = createElement('dialog');

    openDialog(dialog);
    assert.equal(dialog.getAttribute('open'), '');

    closeDialog(dialog);
    assert.equal(dialog.getAttribute('open'), null);
});

test('uses the native API when available and does not reopen an open dialog', () => {
    let opened = 0;
    let closed = 0;
    const dialog = createElement('dialog');
    dialog.showModal = () => {
        opened += 1;
        dialog.open = true;
    };
    dialog.close = () => {
        closed += 1;
        dialog.open = false;
    };

    openDialog(dialog);
    openDialog(dialog);
    assert.equal(opened, 1);

    closeDialog(dialog);
    assert.equal(closed, 1);
});

test('ignores a missing dialog', () => {
    assert.doesNotThrow(() => openDialog(null));
    assert.doesNotThrow(() => closeDialog(null));
});
